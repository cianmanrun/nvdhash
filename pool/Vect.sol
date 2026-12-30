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
    function quoteOf(address) external view returns(address);
    function priceOf(address) external view returns(uint);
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

