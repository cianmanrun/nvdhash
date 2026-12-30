pub struct Wire<'a> {
    pub bytes: Vec<u8>,
    pub sections: Vec<(String, usize)>,
    read: Option<&'a [u8]>,
}
impl<'a> Wire<'a> {
    fn mark(&mut self, name: impl Into<String>) {
        self.sections.push((name.into(), self.bytes.len()))
    }
    fn raw<const N: usize>(&mut self, d: &mut [u8; N]) {
        let i = self.bytes.len();
        if let Some(r) = self.read {
            d.copy_from_slice(&r[i..i + N])
        }
        self.bytes.extend(*d);
    }
    fn f(&mut self, x: &mut F) {
        let mut v = x.as_canonical_u64().to_le_bytes();
        self.raw(&mut v);
        let t = u64::from_le_bytes(v);
        assert!(t < F::ORDER_U64);
        *x = F::new(t);
    }
    fn e(&mut self, v: &mut [E]) {
        for x in v {
            let mut a: [F; 3] = x.as_basis_coefficients_slice().try_into().unwrap();
            for y in &mut a {
                self.f(y)
            }
            *x = E::from(a)
        }
    }
    fn cap(&mut self, c: &mut MerkleCap<F, [u8; 32]>) {
        assert_eq!(c.num_roots(), 1);
        let mut d = c.roots()[0];
        self.raw(&mut d);
        *c = MerkleCap::new(vec![d]);
    }
    pub fn process(p: &mut Pf, pv: &mut [F], read: Option<&'a [u8]>) -> Self {
        let mut b = Self {
            bytes: vec![],
            sections: vec![],
            read,
        };
        b.mark("public");
        for x in pv {
            b.f(x)
        }
        let c = &mut p.commitments;
        for (s, v) in [
            ("traceRoot", &mut c.trace),
            ("quotientRoot", &mut c.quotient_chunks),
            ("maskRoot", c.random.as_mut().unwrap()),
        ] {
            b.mark(s);
            b.cap(v)
        }
        let o = &mut p.opened_values;
        let (m, f) = &mut p.opening_proof;
        b.mark("maskEval");
        b.e(o.random.as_mut().unwrap());
        b.e(&mut m[0][0][0]);
        b.mark("local");
        b.e(&mut o.trace_local);
        b.e(&mut m[1][0][0]);
        b.mark("next");
        b.e(o.trace_next.as_mut().unwrap());
        b.e(&mut m[1][0][1]);
        for (i, q) in o.quotient_chunks.iter_mut().enumerate() {
            b.mark(format!("quotient{i}"));
            b.e(q);
            b.e(&mut m[2][i][0])
        }
        assert_eq!(f.commit_phase_commits.len(), 2);
        assert_eq!(f.commit_phase_openings.len(), 2);
        assert_eq!(f.final_poly.len(), 1 << LOG_END);
        for (i, c) in f.commit_phase_commits.iter_mut().enumerate() {
            b.mark(format!("friRoot{i}"));
            b.cap(c)
        }
        b.mark("final");
        b.e(&mut f.final_poly);
        b.mark("grind");
        b.f(&mut f.query_pow_witness);
        for (i, a) in f.input_openings.iter_mut().enumerate() {
            b.mark(format!("inputRows{i}"));
            let (salt, paths) = &mut a.opening_proof;
            for (rows, salts) in a.opened_values.iter_mut().zip(salt) {
                for (r, s) in rows.iter_mut().zip(salts) {
                    for x in r.iter_mut().chain(s) {
                        b.f(x)
                    }
                }
            }
            b.mark(format!("inputPath{i}"));
            for x in &mut paths.sibling_hashes {
                b.raw(x)
            }
        }
        for (i, a) in f.commit_phase_openings.iter_mut().enumerate() {
            b.mark(format!("friRows{i}"));
            let (salt, paths) = &mut a.opening_proof;
            assert_eq!(a.sibling_values.len(), QUERIES);
            assert_eq!(salt.len(), QUERIES);
            for (r, s) in a.sibling_values.iter_mut().zip(salt) {
                assert_eq!(r.len(), 7);
                assert_eq!(s[0].len(), MASK);
                b.e(r);
                for x in &mut s[0] {
                    b.f(x)
                }
            }
            b.mark(format!("friPath{i}"));
            for x in &mut paths.sibling_hashes {
                b.raw(x)
            }
        }
        if let Some(r) = read {
            assert_eq!(b.bytes.len(), r.len())
        }
        b
    }
}
