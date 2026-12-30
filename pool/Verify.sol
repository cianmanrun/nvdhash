// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
contract Verify {
    uint constant P=0xffffffff00000001;
    uint constant M=0xffffffffffffffff;
    uint constant N=2048;
    uint constant W=38;
    uint constant K=8;
    uint constant Q=35;
    uint constant R=2;
    uint constant H=17;
    uint constant PUB=41;
    uint constant T=8*PUB;
    uint constant O=T+96;
    uint constant A=W+4;
    uint constant D=7; // 3 basis coefficients + 4 masks
    uint constant Z=D+A*2;
    uint constant L=Z+K*D;
    uint constant ROOT=O+24*L;
    uint constant FINAL=ROOT+32*R;
    uint constant NONCE=FINAL+24*64;
    uint constant START=NONCE+8;
    error Invalid(uint step);
    struct State {
        uint z; uint batch; uint[] claims; uint[R] beta;
        uint[Q] index; uint[Q] x; uint[Q] y;
    }
    // Goldilocks cubic trinomial basis 1, u, u^2 with u^3 = u + 1.
    function addE(uint x,uint y) internal pure returns(uint r){
        assembly ("memory-safe") {
            r:=or(or(mod(add(and(x,M),and(y,M)),P),
                shl(64,mod(add(and(shr(64,x),M),and(shr(64,y),M)),P))),
                shl(128,mod(add(shr(128,x),shr(128,y)),P)))
        }
    }
    function subE(uint x,uint y) internal pure returns(uint r){
        assembly ("memory-safe") {
            r:=or(or(mod(sub(add(P,and(x,M)),and(y,M)),P),
                shl(64,mod(sub(add(P,and(shr(64,x),M)),and(shr(64,y),M)),P))),
                shl(128,mod(sub(add(P,shr(128,x)),shr(128,y)),P)))
        }
    }
    function scale(uint x,uint y) internal pure returns(uint r){
        assembly ("memory-safe") {
            r:=or(or(mod(mul(and(x,M),y),P),shl(64,mod(mul(and(shr(64,x),M),y),P))),
                shl(128,mod(mul(shr(128,x),y),P)))
        }
    }
    function mulE(uint x,uint y) internal pure returns(uint r){
        assembly ("memory-safe") {
            let a:=and(x,M) let b:=and(shr(64,x),M) let c:=shr(128,x)
            let d:=and(y,M) let e:=and(shr(64,y),M) let f_:=shr(128,y)
            let h:=add(mul(b,f_),mul(c,e))
            let k:=mul(c,f_)
            r:=or(or(mod(add(mul(a,d),h),P),
                shl(64,mod(add(add(mul(a,e),mul(b,d)),add(h,k)),P))),
                shl(128,mod(add(add(mul(c,d),mul(b,e)),add(mul(a,f_),k)),P)))
        }
    }
    function powE(uint x,uint e) internal pure returns(uint r){
        r=1;
        while(e!=0){if(e&1!=0) r=mulE(r,x); x=mulE(x,x); e>>=1;}
    }
    function fpow(uint x,uint e) internal pure returns(uint r){
        assembly ("memory-safe") {
            r:=1
            for {} e {e:=shr(1,e)} {
                if and(e,1) {r:=mod(mul(r,x),P)}
                x:=mod(mul(x,x),P)
            }
        }
    }
    function invE(uint x) internal pure returns(uint){
        unchecked {
            if(x==0) revert Invalid(1);
            uint a=x&M;uint b=(x>>64)&M;uint c=x>>128;
            uint t=a+c;
            uint u=(t*t+2*P*P-b*(b+c))%P;
            uint v=(c*c+P*P-a*b)%P;
            uint w=(b*b+2*P*P-c*t)%P;
            return scale(u|(v<<64)|(w<<128),fpow((a*u+c*v+b*w)%P,P-2));
        }
    }
    function raw32(uint i) internal pure returns(bytes32 w){
        assembly ("memory-safe"){w:=calldataload(i)}
    }
    function rev(uint x) internal pure returns(uint r){
        assembly ("memory-safe"){
            x:=or(shl(8,and(x,0x00ff00ff00ff00ff)),and(shr(8,x),0x00ff00ff00ff00ff))
            x:=or(shl(16,and(x,0x0000ffff0000ffff)),and(shr(16,x),0x0000ffff0000ffff))
            r:=or(shl(32,and(x,0xffffffff)),shr(32,x))
        }
    }
    function f(uint i) internal pure returns(uint x){
        x=rev(uint(raw32(i))>>192);if(x>=P)revert Invalid(2);
    }
    function eAt(uint i) internal pure returns(uint){
        unchecked{return f(i)|(f(i+8)<<64)|(f(i+16)<<128);}
    }
    function sample(bytes32 h) internal pure returns(bytes32,uint){
        uint t;uint n;uint r;
        while(true){
            uint x=(uint(h)>>(64*t))&M;
            if(x<P){r|=x<<(64*n);if(++n==3)return(h,r);}
            if(++t==4){h=keccak256(abi.encodePacked(h));t=0;}
        }
        revert Invalid(3);
    }
    function transcript(State memory s) internal pure returns(uint alpha){
        bytes32 h=keccak256(abi.encodePacked(hex"c5000000000000000170332d756e69002d737461726b000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000c0695effa7a48008d751b6d1afa79004cb0f9af51a8ac00b610793451e21700d8fcf343d700000000600000000800000000000000000c000000000800000000000000000b000000000800000000000000002600000008000000000000000000000000000800000000000000001a0000000008000000000000000008000000000800000000000000000100000008000000000000000000008000000000000000",raw32(T),msg.data[:T]));
        (h,alpha)=sample(h);
        (h,s.z)=sample(keccak256(abi.encodePacked(h,raw32(T+32),raw32(T+64))));
        (h,s.batch)=sample(keccak256(abi.encodePacked(h,hex"0d010000000000000170332d667269002d7063730000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000aafc5381b152e0096c1b02d7c0b84005e33dddae4084500f4a227f74370610024d51d65fa00000000a8000000080000000000000000030000000008000000000000000001000000000800000000000000000100000008000000000000000000010000000800000000000000000200000000080000000000000000080000000008000000000000000001000000080000000000000000010000000008000000000000000001000000000800000000000000000100000008000000000000000000010000000800000000000000000100000000080000000000000000010000000008000000000000000001800000000000",msg.data[O:ROOT])));
        for(uint j;j<R;j++){
            bytes memory prefix=j==0?bytes(hex"95000000000000000170332d667269000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000006b637931e99f600e8f5de2847e86f006a27440fa260bd003bd37659bd1f7900c1e59fb1a800000000300000000800000000000000000500000000080000000000000000030000000008000000000000000003000000080000000000000000000380000000000000"):bytes("");
            (h,s.beta[j])=sample(keccak256(abi.encodePacked(h,prefix,raw32(ROOT+32*j))));
        }
        h=keccak256(abi.encodePacked(h,msg.data[FINAL:NONCE]));
        f(NONCE);
        h=keccak256(abi.encodePacked(h,msg.data[NONCE:START]));
        if(uint(h)&((1<<17)-1)!=0)revert Invalid(4);
        for(uint i;i<Q;i++){
            uint t=(i+1)%4;
            if(t==0) h=keccak256(abi.encodePacked(h));
            uint a=(uint(h)>>(64*t))&((1<<H)-1);
            s.index[i]=a;
            uint b;
            for(uint j;j<H;j++){b=b*2+(a&1);a>>=1;}
            s.x[i]=fpow(12380578893860276750,b);
        }
    }
    function air(State memory s,uint alpha) internal pure {
        uint[] memory pv=new uint[](PUB);
        for(uint i;i<PUB;i++){
            pv[i]=f(8*i);
            if((i<4 && pv[i]>>40!=0) || (((i>=4 && i<16)||i==40) && pv[i]>>32!=0))revert Invalid(5);
        }
        if(raw32(160)==raw32(192))revert Invalid(9);
        uint[] memory a=new uint[](W);
        uint[] memory b=new uint[](W);
        s.claims=new uint[](L);
        for(uint i;i<L;i++)s.claims[i]=eAt(O+24*i);
        for(uint i;i<W;i++){a[i]=s.claims[D+i];b[i]=s.claims[D+A+i];}
        uint zn=powE(s.z,N);
        uint zh=subE(zn,1);
        if(zh==0)revert Invalid(6);
        uint lhs=constraints(a,b,pv,s.z,alpha,zh);
        // 商多项式的分块落在不同陪集，插值变量为 z^N。
        uint[K] memory points;
        points[0]=fpow(7,N);
        uint g=fpow(16207902636198568418,N);
        for(uint i=1;i<K;i++)points[i]=mulmod(points[i-1],g,P);
        uint sum;
        for(uint i;i<K;i++){
            uint num=1;uint den=1;
            for(uint j;j<K;j++)if(j!=i){
                num=mulE(num,subE(zn,points[j]));
                den=mulmod(den,P+points[i]-points[j],P);
            }
            uint d=Z+D*i;
            uint v=addE(addE(s.claims[d],mulE(1<<64,s.claims[d+1])),mulE(1<<128,s.claims[d+2]));
            sum=addE(sum,mulE(v,mulE(num,fpow(den,P-2))));
        }
        if(lhs!=mulE(sum,zh))revert Invalid(7);
    }
    function hash2(bytes32 a,bytes32 b) internal pure returns(bytes32 h){
        assembly ("memory-safe"){mstore(0,a) mstore(32,b) h:=keccak256(0,64)}
    }
    // 所有查询共享一份剪枝路径，重复下标必须给出相同叶子。
    function auth(State memory s,bytes32[Q] memory hashes,uint skip,uint ptr,bytes32 root,uint stage) internal pure returns(uint){
        unchecked{
            uint[Q] memory keys;
            uint count;
            for(uint i;i<Q;i++){
                uint k=s.index[i]>>skip;
                bytes32 v=hashes[i];
                uint j=count;
                while(j>0 && keys[j-1]>k){keys[j]=keys[j-1];hashes[j]=hashes[j-1];--j;}
                keys[j]=k;hashes[j]=v;++count;
            }
            uint m;
            for(uint j;j<count;j++){
                if(m!=0 && keys[m-1]==keys[j]){
                    if(hashes[m-1]!=hashes[j])revert Invalid(8);
                }else{keys[m]=keys[j];hashes[m++]=hashes[j];}
            }
            for(uint level=skip;level<H;level++){
                count=m;m=0;
                for(uint i;i<count;i++){
                    uint k=keys[i];
                    bytes32 v=hashes[i];
                    if((k&1)==0 && i+1<count && keys[i+1]==k+1){
                        v=hash2(v,hashes[++i]);
                    }else{
                        bytes32 u=raw32(ptr);ptr+=32;
                        v=(k&1)==0?hash2(v,u):hash2(u,v);
                    }
                    keys[m]=k>>1;hashes[m++]=v;
                }
            }
            if(m!=1||hashes[0]!=root)revert Invalid(stage);
            return ptr;
        }
    }
    function batchRows(State memory s,uint ptr,uint size,uint root,uint stage) internal pure returns(uint){
        bytes32[Q] memory h;
        unchecked{
            for(uint i;i<Q;i++){
                for(uint j;j<size;j+=8) f(ptr+j);
                assembly ("memory-safe"){
                    let mem:=mload(64)
                    calldatacopy(mem,ptr,size)
                    mstore(add(h,shl(5,i)),keccak256(mem,size))
                }
                ptr+=size;
            }
            return auth(s,h,0,ptr,raw32(root),stage);
        }
    }
    function reduce(State memory s) internal pure returns(uint ptr){
        unchecked {
            uint a=START;
            uint b=batchRows(s,a,88,T+64,10);
            uint c=batchRows(s,b,8*(A+4),T,11);
            ptr=batchRows(s,c,88*K,T+32,12);
            uint[] memory w=new uint[](L);
            w[0]=1;
            uint d0;uint d1;
            for(uint j;j<L;j++){
                if(j!=0)w[j]=mulE(w[j-1],s.batch);
                uint t=mulE(w[j],s.claims[j]);
                if(j>=D+A && j<Z)d1=addE(d1,t);
                else d0=addE(d0,t);
            }
            for(uint i;i<Q;i++){
                uint u=d0;uint v=d1;
                for(uint j;j<D;j++)u=subE(u,scale(w[j],f(a+8*j)));
                for(uint j;j<A;j++){
                    uint t=f(b+8*j);
                    u=subE(u,scale(w[D+j],t));
                    v=subE(v,scale(w[D+A+j],t));
                }
                for(uint j;j<K;j++)
                    for(uint k;k<D;k++)u=subE(u,scale(w[Z+D*j+k],f(c+88*j+8*k)));
                uint x=mulmod(7,s.x[i],P);
                s.y[i]=addE(mulE(u,invE(subE(s.z,x))),mulE(v,invE(subE(scale(s.z,455906449640507599),x))));
                a+=88;b+=8*(A+4);c+=88*K;
            }
        }
    }
    // Omit precisely the queried value. Hash the full row in bit-reversed order plus salt.
    function friLeaf(uint[8] memory row,uint pos,uint ptr,uint y) private pure returns(bytes32 digest){
        unchecked {
            for(uint k;k<8;k++){
                if(k==pos)row[k]=y;
                else {row[k]=eAt(ptr);ptr+=24;}
            }
            for(uint i;i<32;i+=8)f(ptr+i);
            uint encoded=(rev(y)<<192)|(rev(y>>64)<<128)|(rev(y>>128)<<64);
            assembly ("memory-safe"){
                let a:=mload(64)
                let off:=mul(pos,24)
                calldatacopy(a,sub(ptr,168),off)
                mstore(add(a,off),encoded)
                calldatacopy(add(add(a,off),24),add(sub(ptr,168),off),sub(200,off))
                digest:=keccak256(a,224)
            }
        }
    }
    function fold8(uint[8] memory row,uint t,uint[8] memory omega) private pure returns(uint){
        unchecked {
            // t = beta / subgroup_start. Pair x and -x, then square the challenge ratio.
            for(uint n=4;n>0;n>>=1){
                for(uint k;k<n;k++){
                    uint a=row[2*k];uint b=row[2*k+1];
                    uint ratio=scale(t,omega[(8-((k&1)*2+(k>>1)))&7]);
                    row[k]=addE(addE(a,b),mulE(subE(a,b),ratio));
                }
                t=mulE(t,t);
            }
            return scale(row[0],P-(P-1)/8);
        }
    }
    function folds(State memory s,uint ptr) internal pure {
        unchecked {
            uint[8] memory omega;
            omega[0]=1;
            for(uint i=1;i<8;i++)omega[i]=mulmod(omega[i-1],18446744069397807105,P);
            uint[8] memory row;
            for(uint j;j<R;j++){
                bytes32[Q] memory digests;
                for(uint i;i<Q;i++){
                    uint x=s.x[i];
                    uint pos=(s.index[i]>>(3*j))&7;
                    digests[i]=friLeaf(row,pos,ptr,s.y[i]);
                    uint w=omega[((pos&1)<<2)|(pos&2)|(pos>>2)];
                    uint t=scale(s.beta[j],mulmod(w,fpow(x,P-2),P));
                    s.y[i]=fold8(row,t,omega);
                    s.x[i]=fpow(x,8);
                    ptr+=200;
                }
                ptr=auth(s,digests,3*(j+1),ptr,raw32(ROOT+j*32),20+j);
            }
            if(ptr!=msg.data.length)revert Invalid(30);
            uint[64] memory coeff;
            for(uint j;j<64;j++)coeff[j]=eAt(FINAL+24*j);
            for(uint i;i<Q;i++){
                uint v;
                for(uint j=64;j!=0;)v=addE(scale(v,s.x[i]),coeff[--j]);
                if(v!=s.y[i])revert Invalid(31);
            }
        }
    }
    fallback(bytes calldata) external returns(bytes memory){
        if(msg.data.length<START)revert Invalid(0);
        State memory s;
        uint alpha=transcript(s);
        air(s,alpha);
        uint ptr=reduce(s);
        folds(s,ptr);
        return abi.encode(true);
    }
    
    function airBases(uint[] memory r,uint z,uint zh) private pure {
        uint[] memory d = new uint[](49);
        d[0] = subE(z,1);
        d[1] = subE(z,8548973421900915981);
        r[49] = d[1];
        
        {
            uint x = powE(z,64);
            bytes memory factors = hex"fffffffeff8000010000020000000000f7ffffff0000000100001fffffffe0007fffffff80000001fffffffefffe00010000000800000000ffdfffff000000010000007fffffff80fdffffff02000001fffffffefffff8010000000020000000ffff7fff0000000100000001fffffffefff7ffff00080001fffffffeffffffe10000000000800000fffffdff000000010800000000000000ffffdfff000020017fffffff800000000000000000020000fffffff7000000010020000000000000ffffff7f0000008101fffffffe0000000000000000000800fffffffee00000010000800000000000fffffffd0000000300000000000000200007fffffff80000";
            for (uint i; i < 32; ++i) {
                uint factor;
                assembly ("memory-safe") {
                    factor := and(mload(add(add(factors,8),mul(i,8))),0xffffffffffffffff)
                }
                d[i + 2] = subE(mulE(x,factor),32);
            }
        }
        {
            uint x = powE(z,2);
            bytes memory factors = hex"7d671fbae9d8f2ae811262ff3549f59d7401268e298e044a65c589c2eed9d005d8f2ad81bfed97171268e9d8e04498c0589c35499d0049a42ad8298dd971627159c7eed9763cab610049a3a763811263716270d4b67401273cab60a5fb65c58a4498bfed527d6720";
            for (uint i; i < 13; ++i) {
                uint factor;
                assembly ("memory-safe") {
                    factor := and(mload(add(add(factors,8),mul(i,8))),0xffffffffffffffff)
                }
                d[i + 34] = subE(mulE(x,factor),1024);
            }
        }
        {
            uint x = powE(z,1);
            bytes memory factors = hex"ed2008fc7233be6c9da4011f0e4677ce";
            for (uint i; i < 2; ++i) {
                uint factor;
                assembly ("memory-safe") {
                    factor := and(mload(add(add(factors,8),mul(i,8))),0xffffffffffffffff)
                }
                d[i + 47] = subE(mulE(x,factor),2048);
            }
        }
        // 一次批量求逆，避免每个选择子重复做模幂。
        uint product = 1;
        for (uint i; i < 49; ++i) {
            r[i] = product;
            product = mulE(product,d[i]);
        }
        uint inverse = mulE(zh,invE(product));
        for (uint i = 49; i > 0;) {
            --i;
            r[i] = mulE(r[i],inverse);
            inverse = mulE(inverse,d[i]);
        }
    }

    function constraints(uint[] memory local,uint[] memory next,uint[] memory pv,uint z,uint alpha,uint zh)
        internal pure returns (uint)
    {
        require(local.length == 38 && next.length == 38 && pv.length == 41 && zh != 0);
        uint[] memory r = new uint[](1077);
        airBases(r,z,zh);
        for (uint i; i < 38; ++i) {
            r[50+i] = local[i];
            r[88+i] = next[i];
        }
        for (uint i; i < 41; ++i) r[126+i] = pv[i];
        bytes memory literals = hex"0000000000000001fffffffeffffffff00000000000000027fffffff8000000100000000000000037fffffff80000000fffffffefffffffefffffffefffffffd00000000000000040000000000000005000000000010000000000000000000000000000100000000dd5743e7f2a5a5d9f1dda5b9259dfcb4ce57d6245ddca6b2cea721cce82fb11b488897d85ff51f561140737ccb162218a7eeb9215866ed359bd2976fee49fcc9c0c8f0de580a3fcc4fb2dae6ee8fc793343a89f35f37395b223b525a77ca72c856ccb62574aaa918c4d507d8027af9eda080673cf0b7e95cf0184884eb70dcf8044f10b0cb3d5c69e9e3f7993938f1861b761c80e772f459606cec607a1b5fac14a0c2e1d45f03cd4eace8855398574ff905ca7103eff3e6f8c8f8d20862c059b524fe8bdd678e5afbb7865901a1ec41014ef1197d341346aa62c88e0b29401198ae09a325893803e9dd318bae1f3961cb3a864e58ada44b27515210be112d59b1fc8d402bba1eb1e5b55eb8098ece819725e20825d07394058eb9d810ce9f74f8a6475077968838f7462137299efe1affa2449ed32f8cdc4227d1718c766c3fb5c5096ca959bd044e30525c6f1ddd66fdb25aef2c5bae3bb3cb23eced349ae4ceb0735bf00b2c5fb1f6b8eee9adb94042025f65d6bd13ee26d333161a5bd7946db55cd306d31f7f43c6702827070987be5402dc598c971ea3648177a77b4a840a1a5d953888e072bdebcc8a809dfe6b7889175e2550632349b938957bf4b026c49d293a81cb9641aca68430a7b5762a93a5711f04cdca3d43153d905992d95d2fcb190489f9447540fc1f791b17811334b98bb03d24b7374a56b5938b2136691ce55a4fe979719f3674238634df9c93c45a9a5b2f8fb97bf4e2a97cda44aa4bb5be06270dec69fc3ac1c3362d014864bdcc535ecc4faa2a1120426b48c8353da92e60a9d178a4d188cee1c825e33433fe8946a9249335455baa2702b908682f739cb934b09acf8b9a016184bdb8aeba5b20ad869fc0d0336b323c3f10a56cad002cc64973bcfd8cde99ae8d74b571762af997a27369091c082923bdf4f750d1537750b75ec7f25b95f2394459fbc25e";
        for (uint i; i < 99; ++i) {
            uint c;
            assembly ("memory-safe") {
                c := and(mload(add(add(literals,8),mul(i,8))),0xffffffffffffffff)
            }
            r[167+i] = c;
        }
        // 2 + 11 + 11 位压成三字节，控制运行时代码大小。
        bytes memory program = hex"8010b48018b508510b8020b608610d8028b708710f8030b80881118038b90891138040ba08a1158048bb08b1178050bc08c1198058bd08d11b8060be08e11d8068bf08f11f8070c00901218078c10911238080c20921258088c30931278090c40941298098c509512b80a0c609612d80a8c709712f80b0c809813180b8c909913380c0ca09a13580c8cb09b13780d0cc09c13980d8cd09d13b80e0ce09e13d80e8cf09f13f80f0d00a014180f8d10a11438010d28018d30a29468020d40a39488028d50a494a80e0d60a594c80e8d70a694e80f0d80a795080f8d90a89528010da8018db0aa1558020dc0ab1578028dd0ac15980e0de0ad15b80e8df0ae15d80f0e00af15f80f8e10b01618010e28018e30b19648020e40b29668028e50b396880e0e60b496a80e8e70b596c80f0e80b696e80f8e90b79708010ea8018eb0b91738020ec0ba1758028ed0bb17780e0ee0bc17980e8ef0bd17b80f0f00be17d80f8f10bf17f8010f28018f30c09828020f40c19848028f50c298680e0f60c398880e8f70c498a80f0f80c598c80f8f90c698e8010fa8018fb0c81918020fc0c91938028fd0ca19580e0fe0cb19780e8ff0cc19980f1000cd19b80f9010ce19d8011028019030cf9a08021040d09a28029050d19a480e1060d29a680e9070d39a880f1080d49aa80f9090d59ac0030070d70080d78090d800a0d880b0d900c0d980d0da00e0da80f0db0100db8110dc0120dc8130dd0140dd8150de0160de8170df0180df8190e001a0e081b0191448e19c38e19c441d1c50199538e39c78e39c841d9c901a1628e59cb8e59cc41e1cd01a9718e79cf8e79d041e9d101b1808e99d38e99d441f1d501b98f8eb9d78eb9d841f9d901c19e8ed9db8ed9dc4201dd01c9ad8ef9df8ef9e04209e145382182c1e38190204538204f31c24f382181d03a8e19e98f41ea0f29eb81982081d83b8e39ee8f41ef0f69f00f61f181a02081e03c8e59f48f41f50f99f681a82081e83d8e79f98f41fa0fc1fb0fb9fc0f91fd0f89fe0f91ff81b02081f03e8e9a028f4203100a0481b82081f83f8eba078f4208103209102a0a81c0208200408eda0d8f420e10620f81c8208208418efa128f4213108a14108215105a16105217105a1810021910021a8541ea0199ea01a21d01aa1e01b21f01ba2001c22101ca2210e2238e122410da254f222682c9e30fb9f70ffa2910821010c22b11522c11522d019a238e122f11723051423182d1e30fe1fe0fea3410aa1710b23611aa3711aa38854834111a3a8e123b11ca3c519a3d82d9e30f61ec11a240102a0511b242120a43120a44855035111a468e1247122a4851fa4982e1e310ca1a855836111a4d8e124e12624f525a5082e9e311622d856037111a548e1255129a5652925782f1e311ba38856838111a5b8e125c12d25d52ca5e82f9e3121a44857039111a628e1263130a6453026542b8a782ba6745382d43e857934a6a43404253482c43c853936a6e419053811270537a71436046936a7341904681727541b04681227713b27801302b93aa7a13ca7b53a27c82b82482e27e82c02101382d82128181902214128301482a829a85142286819023143a8801202e83f28a144a8b81902514628d01402c82328f14729082302b148a92419036813294149a95010826011023012298012a9901329a013a9b01429c014a9d01529e015a9f0162a0016aa10172a254baa342e0588252a541b2a69522a714b2a85402a9410aa482e2ab82302581b28f156aae825827157ab00110290152b21452b382e2b4158ab55562b6453857813ab841b08e95caba01482d0152bc8192bd84902944b092817ac015fac184d02d1612c344f09a8182c51622c685102a163ac855f2c943484343d054936acc4198548112ce566acf436847936ad14198478172d341b8478122d516a2d693d2d316bad85692d982ea7e82c821821a8181982216eade82a28516fae0819823170ae283fa8a171ae4819825172ae6823a8f173ae882382b174aea4198378132ec175aed42e8598252ef41baf09522f11772f256e2f382eaab82382581ba8f17b2f785302717c2f982eab417d2fb57aafc41b88f95cafe819abd84982944b893817b02180b0384d82d18230544f89b81830718330885182a184b0a58030b43504443d855936b0e41a055811310587b11437048936b1341a04881731541c04881231718b31893d31518cb1a58a31b82f27e82d02182228181a02218fb2082aa85190b2281a023191b2484028a192b2681a025193b2882428f194b2a82402b195b2c41a03881332e196b2f42f05a82533141c33295233319833458f33582f2ab82402581c28f19c33982f2b419d33b59bb3c41c09095cb3e81a2bd84a02944c094817b421a0b4384e02d1a234545009c8183471a334885202a1a4b4a5a034b43584543e056936b4e41a8568113505a7b51437849936b5341a84981735541c8498123571ab35893d3551acb5a5aa35b82d821822a8181a8221af35f82b2851b036181a8231b1363840a8a1b236581a8251b3367824a8f1b436982482b1b536b41a83981336d1b636e42f85b82537041cb719523721b7b735aeb7482faab82482581ca8f1bbb78159ab3016b7a01182b855b7c1bdb7d857a8a1bf37f8580271c03811bcb825bb38341c89195cb8581aabd84a82944c895817b891c438a84e82d1c5b8c45089d81838e1c6b8f85282a1c83915c3b924250a7825394825a6985884a5cb84b8553989523991cb39a438b9b4278a7827b9d410a8a42604f9cfba082e28a826b9f1d13a38553a08f1ba51d23a64393a782ea8a82739f1d4baa8269e31d5bac439bad82f28a8271e31d7bb043a3b14590824283b38003b443b05041202e82e3b75db3b8818bb94298a7829bbb800bbc42a0a782a3be800bbf42a8a782abc1800bc2854854029bc48578551e2bc65e38ab859bc84283c9800bca459083428bcc8003cd43b85182ebb75e7bd0818bd14230a78233d3800bd44238a7823bd6800bd74240a78243d9800bda028bc88548470233dd8578481ef3df5f00ab859be15ee3e2800be34590844293e58003e643c05282f3b75f43e9818bea0293e1800becc591c6df71cadf79cedf81d2df89d6df91dadf99dedfa1e2dfaa27dfb232dfba3edfc24adfca51dfd258dfda5fdfe266dfea68dff26bdffa6ce00272e00a7de0127fe01aaae022b7e02abbe032cae03acbe042d0e04adae052dbe05af4e062fde06affe0730ce07b0de08312e08b1ce0931de09b36e0a33de0ab3fe0b34ce0bb4de0c352e0cb5ce0d375e0db84e0e386e0eb93e0f395e0fb9ce1039ee10ba1e113a8e11baee123b2e12bb5e133bae13bbde143c0e14bc3e153cbe15bcee163d2e16bd5e173d8e17bdbe183e4e18be7e193ebe19bed";
        for (uint i; i < 811; ++i) {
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
            r[i+266] = out;
        }
        return r[1076];
    }
    
}
