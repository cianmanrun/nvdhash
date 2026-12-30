//! 直接导出 AIR 的断言顺序，避免手工抄写时改变折叠结果。
use crate::air::Pool;
use p3_air::{
    AirLayout, BaseAir, BaseEntry, BaseLeaf, SymbolicExpression, get_all_symbolic_constraints,
};
use p3_field::{PrimeField64, TwoAdicField};
use p3_goldilocks::Goldilocks as F;
use serde_json::{Value, json};
use std::collections::BTreeMap;

type Expr = SymbolicExpression<F>;

// 常量用负下标，以免和输入寄存器冲突。
struct Program {
    width: i32,
    public_count: i32,
    inputs: i32,
    constants: Vec<String>,
    constant_ids: BTreeMap<u64, i32>,
    ops: Vec<[i32; 3]>,
    op_ids: BTreeMap<[i32; 3], i32>,
    visited: BTreeMap<*const Expr, i32>,
}

fn canonical(x: &F) -> String {
    x.as_canonical_u64().to_string()
}

impl Program {
    fn constant(&mut self, x: F) -> i32 {
        *self
            .constant_ids
            .entry(x.as_canonical_u64())
            .or_insert_with(|| {
                self.constants.push(canonical(&x));
                -(self.constants.len() as i32)
            })
    }

    fn emit(&mut self, op: i32, a: i32, b: i32) -> i32 {
        let instruction = if op != 1 && a > b {
            [op, b, a]
        } else {
            [op, a, b]
        };
        *self.op_ids.entry(instruction).or_insert_with(|| {
            let id = self.inputs + self.ops.len() as i32;
            self.ops.push(instruction);
            id
        })
    }

    fn visit(&mut self, e: &Expr) -> i32 {
        let key = e as *const Expr;
        if let Some(&id) = self.visited.get(&key) {
            return id;
        }
        let id = match e {
            Expr::Leaf(leaf) => match leaf {
                BaseLeaf::IsFirstRow => 0,
                BaseLeaf::IsLastRow => 1,
                BaseLeaf::IsTransition => 2,
                BaseLeaf::Constant(x) => self.constant(*x),
                BaseLeaf::Variable(v) => {
                    let start = match v.entry {
                        BaseEntry::Main { offset: 0 } => 3,
                        BaseEntry::Main { offset: 1 } => 3 + self.width,
                        BaseEntry::Public => 3 + 2 * self.width,
                        BaseEntry::Periodic => 3 + 2 * self.width + self.public_count,
                        _ => panic!("unsupported AIR window"),
                    };
                    start + v.index as i32
                }
            },
            Expr::Neg { x, .. } => {
                let a = self.constant(F::new(0));
                let b = self.visit(x);
                self.emit(1, a, b)
            }
            Expr::Add { x, y, .. } | Expr::Sub { x, y, .. } | Expr::Mul { x, y, .. } => {
                let op = match e {
                    Expr::Add { .. } => 0,
                    Expr::Sub { .. } => 1,
                    _ => 2,
                };
                let a = self.visit(x);
                let b = self.visit(y);
                self.emit(op, a, b)
            }
        };
        self.visited.insert(key, id);
        id
    }
}

pub fn export(n: usize) -> Value {
    let air = Pool(n);
    let height = n.checked_mul(1024).unwrap();
    assert!(height.is_power_of_two());
    let layout = AirLayout::from_air::<F>(&air);
    assert_eq!(layout.preprocessed_width, 0);
    let (constraints, ext) = get_all_symbolic_constraints::<F, F, _>(&air, layout);
    assert!(ext.is_empty() && !constraints.is_empty());
    let periodic: Vec<Vec<String>> = air
        .periodic_columns()
        .iter()
        .map(|col| {
            assert!(col.len().is_power_of_two() && col.len() <= height);
            col.iter().map(canonical).collect()
        })
        .collect();
    assert_eq!(periodic.len(), layout.num_periodic_columns);
    let width = layout.main_width as i32;
    let public_count = layout.num_public_values as i32;
    let mut program = Program {
        width,
        public_count,
        inputs: 3 + 2 * width + public_count + periodic.len() as i32,
        constants: vec![],
        constant_ids: BTreeMap::new(),
        ops: vec![],
        op_ids: BTreeMap::new(),
        visited: BTreeMap::new(),
    };
    // 所有节点保持存活，才能按地址去重。
    let roots: Vec<_> = constraints.iter().map(|e| program.visit(e)).collect();
    json!({
        "height": height, "width": width, "publicCount": public_count,
        "generator": canonical(&F::two_adic_generator(height.ilog2() as usize)),
        "periodic": periodic, "constants": program.constants, "ops": program.ops,
        "roots": roots,
    })
}
