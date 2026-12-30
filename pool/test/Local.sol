// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import "../SeloraPool.sol";

contract LocalCoin {
    mapping(address=>uint) public balanceOf;
    mapping(address=>mapping(address=>uint)) public allowance;
    uint public mode;
    address public pool;
    function setup(uint m,address p) external {mode=m;pool=p;}
    function mint(address to,uint qty) external {
        balanceOf[to]+=qty;
        if(mode==1)SeloraPool(payable(pool)).deposit(bytes32(0),"");
    }
    function approve(address who,uint qty) external returns(bool){
        allowance[msg.sender][who]=qty;
        return mode!=2;
    }
    function transferFrom(address a,address b,uint qty) external returns(bool){
        allowance[a][msg.sender]-=qty;
        balanceOf[a]-=qty;balanceOf[b]+=qty;return true;
    }
    function transfer(address to,uint qty) external returns(bool){
        require(mode>=3);
        if(mode==4)return false;
        balanceOf[msg.sender]-=qty;
        balanceOf[to]+=mode==5?qty-qty/10:qty;
        return true;
    }
}
contract LocalCurve {
    address constant W=address(bytes20(hex"e538905cf8410324e03a5a23c1c177a474d59b2b"));
    address public asset;
    address public quote;
    uint public state;
    uint public v;
    uint public r;
    function setup(address t,address q,uint s) external {
        asset=t;quote=q;state=s;
        if(v==0){v=20 ether;r=1066666666 ether;}
    }
    function quoteOf(address) external view returns(address){return quote;}
    function priceOf(address) external view returns(uint){return v*1e18/r;}
    function curves(address t) external view returns(address,uint16,uint16,bool,address,uint128,uint128,uint128,uint128,uint128){
        return (t==asset?address(1):address(0),100,30,state>=3,address(this),0,uint128(v),uint128(r),0,0);
    }
    function swapFactory() external view returns(address){return address(this);}
    function factory() external view returns(address){return address(this);}
    function wrapped() external pure returns(address){return W;}
    function getPair(address,address) external view returns(address){return state==6?address(0):address(this);}
    function token0() external view returns(address){return asset;}
    function token1() external pure returns(address){return W;}
    function quoteBuy(address,uint value) external view returns(uint,uint,uint){
        uint take=value*99/100;
        return (take*r/(v+take),value-take,value);
    }
    function quoteSell(address,uint qty) external view returns(uint,uint){
        uint gross=qty*v/(r+qty);
        return (gross*99/100,gross-gross*99/100);
    }
    function getReserves() external view returns(uint112,uint112,uint32){
        return (uint112(r),uint112(v),0);
    }
    function swap(uint out0,uint out1,address to,bytes calldata) external {
        require(state==3 && (out0==0)!=(out1==0));
        if(out0>0)require(Token(asset).transfer(to,out0));
        if(out1>0)require(Token(W).transfer(to,out1));
        uint a=Token(asset).balanceOf(address(this));
        uint b=Token(W).balanceOf(address(this));
        require(a*b>=r*v);
        r=a;v=b;
    }
    function buy(address t,uint min,address to,uint end) external payable returns(uint qty){
        require(msg.sender==to&&block.timestamp<=end&&t==asset&&state<3);
        uint take=msg.value*99/100;
        qty=take*r/(v+take);
        v+=take;r-=qty;
        require(qty>=min);
        LocalCoin(t).mint(to,qty);
    }
    function sell(address t,uint qty,uint min,address to,uint end) external returns(uint value){
        require(block.timestamp<=end&&t==asset&&state<3);
        require(LocalCoin(t).transferFrom(msg.sender,address(this),qty));
        uint gross=qty*v/(r+qty);
        r+=qty;v-=gross;
        value=gross*99/100;
        require(value>=min);
        (bool ok,)=to.call{value:value}("");require(ok);
    }
}

contract LocalWrapped {
    mapping(address=>uint) public balanceOf;
    function deposit() external payable {balanceOf[msg.sender]+=msg.value;}
    function withdraw(uint amount) external {
        balanceOf[msg.sender]-=amount;
        (bool ok,)=msg.sender.call{value:amount}("");
        require(ok);
    }
    function transfer(address to,uint amount) external returns(bool){
        balanceOf[msg.sender]-=amount;
        balanceOf[to]+=amount;
        return true;
    }
}

contract RejectOKB {
    receive() external payable {revert();}
    function submit(address target,bytes calldata data) external returns(bytes memory result) {
        bool ok;
        (ok,result)=target.call(data);
        if(!ok)assembly ("memory-safe"){revert(add(result,32),mload(result))}
    }
}
