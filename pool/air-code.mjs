// 把约束固化进合约，防止调用方改写指令和周期列。
const P = 0xffffffff00000001n;
function pow(x, n) {
    let y = 1n;
    for (; n; n = Math.floor(n / 2)) {
        if (n % 2) y = y * x % P;
        x = x * x % P;
    }
    return y;
}

function hex(n, bytes) {
    const s = n.toString(16);
    if (n < 0 || s.length > 2 * bytes) throw Error('AIR operand overflow');
    return s.padStart(2 * bytes, '0');
}

export function airCode({height, generator, width, publicCount, periodic, constants, ops, roots}) {
    const g = BigInt(generator);
    if (pow(g, height) !== 1n || pow(g, height / 2) !== P - 1n)
        throw Error('Invalid trace generator');
    const last = pow(g, height - 1);

    // 同周期各列共享非零采样点的拉格朗日基。
    const groups = new Map();
    for (const col of periodic) {
        const m = col.length;
        if (!m || height % m) throw Error('Invalid AIR period');
        if (!groups.has(m)) groups.set(m, new Map());
        const indices = groups.get(m);
        col.forEach((x, i) => { if (BigInt(x)) indices.set(i, 0); });
    }
    let count = 2;
    let init = '';
    for (const [m, indices] of groups) {
        if (!indices.size) continue;
        const start = count;
        let factors = '';
        for (const i of indices.keys()) {
            indices.set(i, count++);
            const factor = BigInt(m) * pow(g, height - i * (height / m)) % P;
            factors += hex(factor, 8);
        }
        init += `
        {
            uint x = powE(z,${height / m});
            bytes memory factors = hex"${factors}";
            for (uint i; i < ${indices.size}; ++i) {
                uint factor;
                assembly ("memory-safe") {
                    factor := and(mload(add(add(factors,8),mul(i,8))),0xffffffffffffffff)
                }
                d[i + ${start}] = subE(mulE(x,factor),${m});
            }
        }`;
    }

    const local = count + 1, next = local + width, pv = next + width;
    const base = pv + publicCount;
    const values = new Map();
    function constant(x) {
        x = BigInt(x);
        if (x < 0n || x >= P) throw Error('Noncanonical AIR constant');
        if (!values.has(x)) values.set(x, base + values.size);
        return values.get(x);
    }
    const constIds = constants.map(constant);
    constant(0n);
    for (const col of periodic)
        for (const x of col) if (BigInt(x) !== 1n) constant(x);
    const dest = base + values.size;
    const code = [];
    function emit(op, a, b) {
        const result = dest + code.length;
        if (![a,b].every(i => Number.isSafeInteger(i) && i >= 0 && i < result))
            throw Error('Invalid AIR operand');
        code.push([op,a,b]);
        return result;
    }
    const ids = [0, 1, count, ...Array.from({length: base - local}, (_, i) => local + i)];
    for (const col of periodic) {
        let sum;
        col.forEach((x, i) => {
            const c = BigInt(x);
            if (!c) return;
            const basis = groups.get(col.length).get(i);
            const term = c === 1n ? basis : emit(2, basis, constant(c));
            sum = sum === undefined ? term : emit(0, sum, term);
        });
        ids.push(sum ?? constant(0n));
    }
    const read = i => i < 0 ? constIds[-i-1] : ids[i];
    for (const [op,a,b] of ops) {
        if (![0,1,2].includes(op)) throw Error('Unknown AIR opcode');
        ids.push(emit(op,read(a),read(b)));
    }
    let acc = constant(0n);
    for (const root of roots) acc = emit(3, acc, read(root));
    if (dest + code.length > 2048 || !roots.length) throw Error('Unsupported AIR size');
    const packed = code.map(([op,a,b]) => hex((op << 22) | (a << 11) | b, 3)).join('');
    const literals = [...values.keys()].map(x => hex(x,8)).join('');
    return `
    function airBases(uint[] memory r,uint z,uint zh) private pure {
        uint[] memory d = new uint[](${count});
        d[0] = subE(z,1);
        d[1] = subE(z,${last});
        r[${count}] = d[1];
        ${init}
        // 一次批量求逆，避免每个选择子重复做模幂。
        uint product = 1;
        for (uint i; i < ${count}; ++i) {
            r[i] = product;
            product = mulE(product,d[i]);
        }
        uint inverse = mulE(zh,invE(product));
        for (uint i = ${count}; i > 0;) {
            --i;
            r[i] = mulE(r[i],inverse);
            inverse = mulE(inverse,d[i]);
        }
    }

    function constraints(uint[] memory local,uint[] memory next,uint[] memory pv,uint z,uint alpha,uint zh)
        internal pure returns (uint)
    {
        require(local.length == ${width} && next.length == ${width} && pv.length == ${publicCount} && zh != 0);
        uint[] memory r = new uint[](${dest + code.length});
        airBases(r,z,zh);
        for (uint i; i < ${width}; ++i) {
            r[${local}+i] = local[i];
            r[${next}+i] = next[i];
        }
        for (uint i; i < ${publicCount}; ++i) r[${pv}+i] = pv[i];
        bytes memory literals = hex"${literals}";
        for (uint i; i < ${values.size}; ++i) {
            uint c;
            assembly ("memory-safe") {
                c := and(mload(add(add(literals,8),mul(i,8))),0xffffffffffffffff)
            }
            r[${base}+i] = c;
        }
        // 2 + 11 + 11 位压成三字节，控制运行时代码大小。
        bytes memory program = hex"${packed}";
        for (uint i; i < ${code.length}; ++i) {
            uint op;
            uint a;
            uint b;
            assembly ("memory-safe") {
                let word := mload(add(add(program,3),mul(i,3)))
                op := and(shr(22,word),3)
                let regs := add(r,32)
                a := mload(add(regs,shl(5,and(shr(11,word),2047))))
                b := mload(add(regs,shl(5,and(word,2047))))
            }
            uint out;
            if (op == 0) out = addE(a,b);
            else if (op == 1) out = subE(a,b);
            else if (op == 2) out = mulE(a,b);
            else out = addE(mulE(a,alpha),b);
            r[i+${dest}] = out;
        }
        return r[${acc}];
    }
    `;
}
