// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import "../SeloraPool.sol";

contract Batch {
    struct Snapshot {
        uint gasUsed; uint okb; uint tokens; uint okbFee; uint tokenFee;
        uint quotedSell; uint relayedToken; uint received; uint receivedToken; uint relayed; uint net; bytes32 root;
    }
    error Step(uint stage,bytes reason);
    receive() external payable {}
    function run(SeloraPool pool,address token,address recipient,bytes[4] calldata calls)
        external payable returns(uint height,bool graduated,Snapshot[4] memory s){
        height=block.number;
        (,,,graduated,,,,,,)=Curve(0x57350aAC04DcbfDa0aDCCE69808232D138f57Bd4).curves(token);
        for(uint i;i<4;i++){
            if(calls[i].length==0)break;
            uint g=gasleft();
            (bool ok,bytes memory result)=address(pool).call{value:i==0?msg.value:0}(calls[i]);
            uint cost=g-gasleft();
            if(!ok)revert Step(i,result);
            uint quotedSell;
            if(i==1 && calls[2].length==0){
                (,,SeloraPool.Order memory order,)=abi.decode(calls[i][4:],(bytes,bytes,SeloraPool.Order,bytes[3]));
                (,,,quotedSell)=pool.quote(token,address(0),abi.decode(result,(uint96)),order.relayFee);
            }
            address f=pool.treasury();
            s[i]=Snapshot(cost,address(pool).balance,Token(token).balanceOf(address(pool)),
                pool.credit(address(0),f),pool.credit(token,f),quotedSell,Token(token).balanceOf(address(this)),recipient.balance,Token(token).balanceOf(recipient),address(this).balance,
                result.length==0?0:abi.decode(result,(uint)),pool.root());
        }
    }
}
