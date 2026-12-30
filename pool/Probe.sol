// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface Token {
    function balanceOf(address) external view returns(uint);
    function approve(address,uint) external returns(bool);
    function transfer(address,uint) external returns(bool);
    function deposit() external payable;
    function withdraw(uint) external;
}
interface Curve {
    function buy(address,uint,address,uint) external payable returns(uint);
    function sell(address,uint,uint,address,uint) external returns(uint);
    function quoteBuy(address,uint) external view returns(uint,uint,uint);
    function quoteSell(address,uint) external view returns(uint,uint);
    function curves(address) external view returns(address,uint16,uint16,bool,address,uint128,uint128,uint128,uint128,uint128);
    function swapFactory() external view returns(address);
}
interface Factory {
    function factory() external view returns(address);
    function wrapped() external view returns(address);
    function getPair(address,address) external view returns(address);
}
interface Pair {
    function token0() external view returns(address);
    function token1() external view returns(address);
    function getReserves() external view returns(uint112,uint112,uint32);
    function swap(uint,uint,address,bytes calldata) external;
}

contract Probe {
    Curve constant c = Curve(address(bytes20(hex"57350aac04dcbfda0adcce69808232d138f57bd4")));
    Token constant w = Token(address(bytes20(hex"e538905cf8410324e03a5a23c1c177a474d59b2b")));
    error Failed(uint stage,bytes reason);
    receive() external payable {}

    function info(address t) external view returns(bool graduated,address pair,address factory,address found) {
        (,,,graduated,pair,,,,,) = c.curves(t);
        Factory s = Factory(c.swapFactory());
        require(s.wrapped() == address(w));
        factory = s.factory();
        found = Factory(factory).getPair(t,address(w));
    }
    function swap(Pair p,Token input,uint amount,uint stage) private {
        bool first = p.token0() == address(input);
        (uint a,uint b,) = p.getReserves();
        if (!first) (a,b)=(b,a);
        require(input.transfer(address(p),amount));
        uint net = (input.balanceOf(address(p))-a)*997;
        uint out = net*b/(a*1000+net);
        try p.swap(first?0:out,first?out:0,address(this),"") {}
        catch(bytes memory e) {revert Failed(stage,e);}
    }
    function trade(Token t,Pair p) external payable returns(uint bought,uint returned,uint buyGas,uint sellGas,uint residual,uint height) {
        address me=address(this);
        uint start=t.balanceOf(me);
        uint g=gasleft();
        if(address(p)==address(0)){
            try c.buy{value:msg.value}(address(t),1,me,block.timestamp+60) {}
            catch(bytes memory e) {revert Failed(1,e);}
        } else {
            require((p.token0()==address(w) && p.token1()==address(t)) ||
                    (p.token1()==address(w) && p.token0()==address(t)));
            w.deposit{value:msg.value}();
            swap(p,w,msg.value,4);
        }
        bought=t.balanceOf(me)-start;
        require(bought>0);
        uint before=me.balance;
        buyGas=g-gasleft();
        g=gasleft();
        if(address(p)==address(0)){
            try t.approve(address(c),bought) returns(bool ok){require(ok);}
            catch(bytes memory e) {revert Failed(2,e);}
            try c.sell(address(t),bought,1,me,block.timestamp+60) {}
            catch(bytes memory e) {revert Failed(3,e);}
        } else {
            uint base=w.balanceOf(me);
            swap(p,t,bought,5);
            w.withdraw(w.balanceOf(me)-base);
        }
        returned=me.balance-before;
        residual=t.balanceOf(me)-start;
        sellGas=g-gasleft();
        height=block.number;
        require(returned>0 && residual==0);
    }
}
