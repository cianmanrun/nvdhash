// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

abstract contract Tree {
    uint256 constant P = 0xffffffff00000001;
    uint256 constant DEPTH = 20;
    bytes32[DEPTH] internal frontier;
    bytes32 private currentRoot;
    uint256 public count;
    uint32 public treeId;
    mapping(bytes32=>bool) public roots;
    mapping(uint32=>mapping(bytes32=>bool)) public inTree;

    function root() public view returns (bytes32) {
        return count == 0 ? bytes32(0x00e7fe8fe18bbb95ca015eee92ef690a7289e9dbf66873627b50fd5204138fac) : currentRoot;
    }

    // Plonky3 p3-goldilocks 0.8.0，宽 8。每个域元素按 8 字节大端排列，供各层共用。
    bytes constant ROUNDS =
        hex"dd5743e7f2a5a5d9cb3a864e58ada44bffa2449ed32f8cdc42025f65d6bd13ee"
        hex"7889175e2550632334b98bb03d24b737bdcc535ecc4faa2a5b20ad869fc0d033"
        hex"f1dda5b9259dfcb427515210be112d594227d1718c766c3f26d333161a5bd794"
        hex"49b938957bf4b0264a56b5938b2136691120426b48c8353d6b323c3f10a56cad"
        hex"ce57d6245ddca6b2b1fc8d402bba1eb1b5c5096ca959bd046db55cd306d31f7f"
        hex"c49d293a81cb96411ce55a4fe979719fa92e60a9d178a4d1002cc64973bcfd8c"
        hex"cea721cce82fb11be5b55eb8098ece814e30525c6f1ddd6643c6702827070987"
        hex"aca68430a7b5762a3674238634df9c9388cee1c825e33433de99ae8d74b57176"
        hex"014ef1197d3413469725e20825d07394fdb25aef2c5bae3bbe5402dc598c971e"
        hex"93a5711f04cdca3dc45a9a5b2f8fb97bfe8946a9249335452af997a27369091c"
        hex"aa62c88e0b294011058eb9d810ce9f74b3cb23eced349ae4a3648177a77b4a84"
        hex"43153d905992d95df4e2a97cda44aa4b5baa2702b908682f082923bdf4f750d1"
        hex"98ae09a325893803f8a6475077968838ceb0735bf00b2c5f0a1a5d953888e072"
        hex"2fcb190489f94475b5be06270dec69fc739cb934b09acf8b537750b75ec7f25b"
        hex"e9dd318bae1f3961f7462137299efe1ab1f6b8eee9adb940bdebcc8a809dfe6b"
        hex"40fc1f791b1781133ac1c3362d0148649a016184bdb8aeba95f2394459fbc25e"
        hex"488897d85ff51f561140737ccb162218a7eeb9215866ed359bd2976fee49fcc9"
        hex"c0c8f0de580a3fcc4fb2dae6ee8fc793343a89f35f37395b223b525a77ca72c8"
        hex"56ccb62574aaa918c4d507d8027af9eda080673cf0b7e95cf0184884eb70dcf8"
        hex"044f10b0cb3d5c69e9e3f7993938f1861b761c80e772f459606cec607a1b5fac"
        hex"14a0c2e1d45f03cd4eace8855398574ff905ca7103eff3e6f8c8f8d20862c059"
        hex"b524fe8bdd678e5afbb7865901a1ec41";

    // 预计算 H(空, 空)，避免每次插入额外执行 19 次置换。
    bytes constant EMPTY =
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"777e4afeaaf2e6a1606c248e5ef427da862e82242b2c500161ea532cc4c908c7"
        hex"44cba66bf305d9b42e2c15b74f85ffad475f88952f0de1ca42a9f86cdae8142d"
        hex"dc989beff36cf88c717975c3f8245c83859a5ce97f691b034fe59f75202f9457"
        hex"67320f012ddc066089ac4355dcfa810fd84e9f0126de8f74074e1b578f74137d"
        hex"5aabb3267b18111e76503bf7db932683b96c5196cf6130690af9da1d9adb824e"
        hex"01b3db38f65387b95f9e14c3cc3bcd19e65fdee7b92d5471db0cbab0195ae0c3"
        hex"91c03073238c424e395f1c309189250b37f361cefc67846364c7c58a6b4f2e9e"
        hex"5806a4b7bb83e5781391e434442fda4e777df5d048e489cf6ba087dbbd2dc728"
        hex"c06a091aad2206f6faa256316ce2062d3586222ebe3d4d0dea35a67ee575678b"
        hex"6400f62a2b4314fd9b3ba168a9b804e5999841ce0f69e1092d12f33d65ea8783"
        hex"7871f210dd49a8348682aa8bd51d0ae55fa6d4547efbe550df4282177c9e773a"
        hex"f288a0b325c59c4709e4833a9895a1d76ac784216a72f4cc1afe5c65afe06974"
        hex"1bfe7bc70ebd485f42bc7c4dd44d8ca9bda77d4ccb92a3080c93448026e984a7"
        hex"9ce18cebf44362f9c55ab1582b8f8f73c26d7279a8bc877080355b404fe541c8"
        hex"b897bb73e0aed86c6a4dcd45e18adda59c56f516198e695ec7234c1aec1295fb"
        hex"f0595195c2a7e5a0164f51277bd8cecfecc8ac17856a04116f304a3abb66f963"
        hex"54d9057d2ea44cf79efd47e3572d6e5ef9d9841f5f49ee94bd282c76e8b9273e"
        hex"c5bf03165569adb4e0206abc20626b83def453bca26800dbc4b139f4f79b8db4"
        hex"354fe98b611b9dc974b65e14a31ed235d850ad2810c199ffe4cac488c9a46064";

    function insert(bytes32 leaf) internal returns (bytes32 node) {
        if(count==1<<DEPTH){ ++treeId; count=0; }
        uint256 index = count;
        require(index < 1 << DEPTH && leaf != 0);
        for (uint256 i; i < 4; ++i) require(uint64(uint256(leaf) >> (64 * i)) < P);

        bytes memory rc = ROUNDS;
        bytes memory zeros = EMPTY;
        node = leaf;
        bool saved;
        for (uint256 i; i < DEPTH; ++i) {
            if ((index & 1) == 0) {
                // 只有第一个左节点是本次新完成的左子树，上层尚未填满。
                if (!saved) {
                    frontier[i] = node;
                    saved = true;
                }
                bytes32 sibling;
                assembly ("memory-safe") { sibling := mload(add(add(zeros, 32), shl(5, i))) }
                (,node) = permute(node, sibling, rc);
            } else {
                (,node) = permute(frontier[i], node, rc);
            }
            index >>= 1;
        }
        currentRoot = node;
        roots[node]=true;
        inTree[treeId][node]=true;
        ++count;
    }

    function permute(bytes32 left, bytes32 right, bytes memory rc)
        internal pure returns (bytes32 first, bytes32 last)
    {
        assembly ("memory-safe") {
            function unpack(t, v) {
                mstore(t, shr(192, v))
                mstore(add(t, 32), and(shr(128, v), 0xffffffffffffffff))
                mstore(add(t, 64), and(shr(64, v), 0xffffffffffffffff))
                mstore(add(t, 96), and(v, 0xffffffffffffffff))
            }
            function pack(t) -> v {
                v := or(shl(192, mload(t)), shl(128, mload(add(t, 32))))
                v := or(v, or(shl(64, mload(add(t, 64))), mload(add(t, 96))))
            }
            function sbox(v, k) -> y {
                let x := add(v, shr(192, mload(k)))
                // x < 2P，x³ 与 (x³ mod P)² 均可直接在 256 位内相乘。
                let cube := mod(mul(mul(x, x), x), P)
                y := mulmod(mul(cube, cube), x, P)
            }
            function m4(t) {
                let a := mload(t)
                let b := mload(add(t, 32))
                let c := mload(add(t, 64))
                let d := mload(add(t, 96))
                let u := add(a, b)
                let v := add(c, d)
                let s := add(u, v)
                mstore(t, add(add(s, b), u))
                mstore(add(t, 32), add(add(s, b), shl(1, c)))
                mstore(add(t, 64), add(add(s, d), v))
                mstore(add(t, 96), add(add(s, d), shl(1, a)))
            }
            function pair(t) {
                let a := mload(t)
                let b := mload(add(t, 128))
                let s := add(a, b)
                mstore(t, mod(add(s, a), P))
                mstore(add(t, 128), mod(add(s, b), P))
            }
            function mix(t) {
                m4(t)
                m4(add(t, 128))
                pair(t)
                pair(add(t, 32))
                pair(add(t, 64))
                pair(add(t, 96))
            }
            function full(t, k) {
                for { let end := add(k, 256) } lt(k, end) { k := add(k, 64) } {
                    mstore(add(t, 0), sbox(mload(add(t, 0)), add(k, 0)))
                    mstore(add(t, 32), sbox(mload(add(t, 32)), add(k, 8)))
                    mstore(add(t, 64), sbox(mload(add(t, 64)), add(k, 16)))
                    mstore(add(t, 96), sbox(mload(add(t, 96)), add(k, 24)))
                    mstore(add(t, 128), sbox(mload(add(t, 128)), add(k, 32)))
                    mstore(add(t, 160), sbox(mload(add(t, 160)), add(k, 40)))
                    mstore(add(t, 192), sbox(mload(add(t, 192)), add(k, 48)))
                    mstore(add(t, 224), sbox(mload(add(t, 224)), add(k, 56)))
                    mix(t)
                }
            }
            function partials(t, k) {
                let a := mload(t)
                let b := mload(add(t, 32))
                let c := mload(add(t, 64))
                let d := mload(add(t, 96))
                let e := mload(add(t, 128))
                let f := mload(add(t, 160))
                let g := mload(add(t, 192))
                let h := mload(add(t, 224))
                for { let end := add(k, 176) } lt(k, end) { k := add(k, 8) } {
                    a := sbox(a, k)
                    let s := add(add(add(a, b), add(c, d)), add(add(e, f), add(g, h)))
                    a := mod(add(s, mul(a, 0xfffffffeffffffff)), P)
                    b := mod(add(s, b), P)
                    c := mod(add(s, shl(1, c)), P)
                    d := mod(add(s, mul(d, 0x7fffffff80000001)), P)
                    e := mod(add(s, mul(e, 3)), P)
                    f := mod(add(s, mul(f, 0x7fffffff80000000)), P)
                    g := mod(add(s, mul(g, 0xfffffffefffffffe)), P)
                    h := mod(add(s, mul(h, 0xfffffffefffffffd)), P)
                }
                mstore(add(t, 0), a)
                mstore(add(t, 32), b)
                mstore(add(t, 64), c)
                mstore(add(t, 96), d)
                mstore(add(t, 128), e)
                mstore(add(t, 160), f)
                mstore(add(t, 192), g)
                mstore(add(t, 224), h)
            }
            let t := mload(0x40)
            unpack(t, left)
            unpack(add(t, 128), right)
            mix(t)
            full(t, add(rc, 32))
            partials(t, add(rc, 544))
            full(t, add(rc, 288))
            first := pack(t)
            last := pack(add(t, 128))
        }
    }
}
