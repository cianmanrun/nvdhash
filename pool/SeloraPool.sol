// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import "./Tree.sol";
import "./Vect.sol";

contract SeloraPool is Tree {
    Curve constant C=Curve(0x57350aAC04DcbfDa0aDCCE69808232D138f57Bd4);
    Token constant W=Token(address(bytes20(hex"e538905cf8410324e03a5a23c1c177a474d59b2b")));
    address public immutable verifier;
    uint16 public immutable feeBps;
    address public immutable treasury;
    uint public addressCap;
    uint public totalCap;
    address public guardian;
    bool public depositsPaused;
    mapping(address=>uint) public deposits;
    mapping(bytes32=>bool) public spent;
    mapping(address=>mapping(address=>uint)) public credit;
    bool private locked;
    uint public minDeposit;

    struct Order {
        address tokenIn; uint96 amountIn; address tokenOut; uint96 minOut;
        uint64 deadline; uint8 triggerKind; uint triggerPrice;
        address executor; uint96 relayFee; bytes32 partialOut;
    }
    struct Exit {
        address token; uint96 amount; address recipient; uint64 deadline;
        address executor; uint96 relayFee; bytes[2] memos;
    }

    event Note(uint32 tree,uint index,bytes32 leaf,uint96 amount,bytes memo);
    event Spent(bytes32 nullifier);
    event Fill(address tokenIn,address tokenOut,uint96 amountIn,uint swapIn,uint gross,uint fee,uint relay,uint96 net);
    event Payout(address token,address recipient,uint amount);
    event Credit(address token,address recipient,uint amount);
    event AddressCapChanged(uint limit);
    event TotalCapChanged(uint limit);
    event MinDepositChanged(uint limit);
    event DepositsPaused(bool paused);
    event GuardianTransferred(address previous,address next);
    error NotGuardian(); error Paused(); error InvalidGuardian();
    error Reentry(); error Cap(); error InvalidAmount(); error BadPartial(); error BadMemo();
    error Expired(); error Executor(); error Trigger(); error NotVect(); error NonNative();
    error PairMismatch(); error LockedToken(); error TransferFailed(); error BalanceDelta();
    error UnknownRoot(); error AlreadySpent(); error Statement(); error Fee(); error ExternalData();
    error InvalidProof(); error Minimum(); error InvalidRoute();

    constructor(address verifier_,uint16 bps,address collector,uint perAddress,uint total,address guardian_){
        require(verifier_.code.length>0 && bps<10000 && collector!=address(0) && collector!=address(this));
        verifier=verifier_; feeBps=bps; treasury=collector;
        addressCap=perAddress; totalCap=total;
        _guardian(guardian_);
    }
    modifier onlyGuardian(){
        if(msg.sender!=guardian||guardian==address(0))revert NotGuardian();
        _;
    }
    function setAddressCap(uint limit) external onlyGuardian {
        addressCap=limit;
        emit AddressCapChanged(limit);
    }
    function setTotalCap(uint limit) external onlyGuardian {
        totalCap=limit;
        emit TotalCapChanged(limit);
    }
    // 抬高灌垃圾叶子的成本。只挡新存入，碰不到已有余额。
    function setMinDeposit(uint limit) external onlyGuardian {
        minDeposit=limit;
        emit MinDepositChanged(limit);
    }
    function setDepositsPaused(bool paused) external onlyGuardian {
        depositsPaused=paused;
        emit DepositsPaused(paused);
    }
    function _guardian(address next) private {
        if(next==address(this))revert InvalidGuardian();
        emit GuardianTransferred(guardian,next);
        guardian=next;
    }
    function transferGuardian(address next) external onlyGuardian {
        if(next==address(0))revert InvalidGuardian();
        _guardian(next);
    }
    function renounceGuardian() external onlyGuardian {
        _guardian(address(0));
    }
    function deposited() external view returns(uint) {
        return address(this).balance;
    }
    modifier guard(){
        if(locked) revert Reentry();
        locked=true; _; locked=false;
    }
    receive() external payable {require(msg.sender==address(C)||msg.sender==address(W));}

    function _coin(bytes32 part,address token,uint96 amount) private pure returns(bytes32 leaf){
        for(uint i;i<4;i++) if(uint64(uint(part)>>(64*i))>=P)revert BadPartial();
        bytes memory rc=ROUNDS;
        (,bytes32 cap)=permute(part,bytes32(uint(3)),rc);
        uint a=uint160(token);
        uint asset;
        for(uint i;i<4;i++){asset=(asset<<64)|(a&0xffffffffff); a>>=40;}
        uint value=(uint(uint32(amount))<<192)|(uint(uint32(amount>>32))<<128)|(uint(amount>>64)<<64)|4;
        (bytes32 h,)=permute(bytes32(asset),bytes32(value),rc);
        (leaf,)=permute(h,cap,rc);
    }
    function _append(bytes32 leaf,uint96 amount,bytes calldata memo) private {
        if(memo.length>256)revert BadMemo();
        insert(leaf);
        emit Note(treeId,count-1,leaf,amount,memo);
    }
    function deposit(bytes32 part,bytes calldata memo) external payable guard {
        if(depositsPaused)revert Paused();
        if(msg.value==0||msg.value<minDeposit||msg.value>type(uint96).max)revert InvalidAmount();
        deposits[msg.sender]+=msg.value;
        if(deposits[msg.sender]>addressCap||address(this).balance>totalCap)revert Cap();
        _append(_coin(part,address(0),uint96(msg.value)),uint96(msg.value),memo);
    }

    // 地址和数额按低位分片，摘要按域元素顺序。两者在证明里均为 u64 小端。
    function _field(bytes calldata v,uint i) private pure returns(uint x){
        assembly ("memory-safe"){
            x:=shr(192,calldataload(add(v.offset,shl(3,i))))
            x:=or(shl(8,and(x,0x00ff00ff00ff00ff)),and(shr(8,x),0x00ff00ff00ff00ff))
            x:=or(shl(16,and(x,0x0000ffff0000ffff)),and(shr(16,x),0x0000ffff0000ffff))
            x:=or(shl(32,and(x,0xffffffff)),shr(32,x))
        }
    }
    function _digest(bytes calldata v,uint i) private pure returns(bytes32){
        return bytes32((_field(v,i)<<192)|(_field(v,i+1)<<128)|(_field(v,i+2)<<64)|_field(v,i+3));
    }
    function _spend(bytes calldata proof,bytes calldata v,address token,uint96 amount,bytes32 ext) private {
        if(v.length!=328||proof.length+328>116320||amount==0)revert Statement();
        bytes32 root_=_digest(v,16);
        if(!roots[root_]||!inTree[uint32(_field(v,40))][root_])revert UnknownRoot();
        bytes32 n=_digest(v,20);
        bytes32 m=_digest(v,24);
        if(spent[n]||spent[m]||n==m)revert AlreadySpent();
        for(uint i;i<4;i++)if(_field(v,i)!=((uint160(token)>>(40*i))&0xffffffffff))revert Statement();
        for(uint i;i<3;i++)if(_field(v,4+i)!=uint32(amount>>(32*i)))revert Statement();
        if(_field(v,7)!=feeBps)revert Fee();
        for(uint i;i<8;i++)if(_field(v,8+i)!=uint32(uint(ext)>>(32*i)))revert ExternalData();
        (bool ok,bytes memory ret)=verifier.staticcall(bytes.concat(v,proof));
        if(!ok||ret.length!=32||!abi.decode(ret,(bool)))revert InvalidProof();
        spent[n]=true; spent[m]=true;
        emit Spent(n); emit Spent(m);
    }
    function _time(uint deadline,address executor) private view {
        if(block.timestamp>deadline)revert Expired();
        if(executor!=address(0)&&msg.sender!=executor)revert Executor();
    }
    function _route(address t) private view returns(Pair pair){
        (address creator,,,bool graduated,address p,,,,,)=C.curves(t);
        if(creator==address(0)||t.code.length==0)revert NotVect();
        if(C.quoteOf(t)!=address(0))revert NonNative();
        if(!graduated)return Pair(address(0));
        Factory s=Factory(C.swapFactory());
        if(p==address(0)||s.wrapped()!=address(W)||Factory(s.factory()).getPair(t,address(W))!=p)revert PairMismatch();
        pair=Pair(p);
        address a=pair.token0(); address b=pair.token1();
        if(!((a==t&&b==address(W))||(b==t&&a==address(W))))revert PairMismatch();
    }
    function _price(address t,Pair p) private view returns(uint){
        if(address(p)==address(0))return C.priceOf(t);
        (uint a,uint b,)=p.getReserves();
        return p.token0()==t?b*1e18/a:a*1e18/b;
    }
    function price(address t) external view returns(uint){return _price(t,_route(t));}
    function _balance(address t,address who) private view returns(uint){
        return t==address(0)?who.balance:Token(t).balanceOf(who);
    }
    function _pay(address t,address to,uint qty) private {
        if(qty==0)return;
        if(to==address(0)||to==address(this))revert TransferFailed();
        uint before=_balance(t,address(this));
        if(t==address(0)){
            (bool ok,)=to.call{value:qty}("");
            if(!ok)revert TransferFailed();
        }else{
            uint recipient=_balance(t,to);
            if(!Token(t).transfer(to,qty))revert TransferFailed();
            if(_balance(t,to)!=recipient+qty)revert BalanceDelta();
        }
        if(_balance(t,address(this))+qty!=before)revert BalanceDelta();
        emit Payout(t,to,qty);
    }
    function _credit(address to,uint qty) private {
        if(qty==0)return;
        credit[address(0)][to]+=qty;
        emit Credit(address(0),to,qty);
    }
    function _relay(address t,uint qty) private {
        if(qty==0)return;
        if(t!=address(0)){_pay(t,msg.sender,qty);return;}
        // Bound receiver work and ignore return data. A failed payment becomes a pull credit.
        (bool ok,)=msg.sender.call{value:qty,gas:30000}("");
        if(ok)emit Payout(t,msg.sender,qty);
        else _credit(msg.sender,qty);
    }
    function _claim(address t,address to) private {
        if(t!=address(0))revert LockedToken();
        uint qty=credit[t][msg.sender];
        credit[t][msg.sender]=0;
        _pay(t,to,qty);
    }
    function claim(address t) external guard {_claim(t,msg.sender);}
    function claimTo(address t,address recipient) external guard {_claim(t,recipient);}

    function _afterFees(uint value,uint relay) private view returns(uint remaining,uint fee){
        fee=value*feeBps/10000;
        if(value<=fee+relay)revert Minimum();
        remaining=value-fee-relay;
    }
    function _amountOut(uint received,uint a,uint b) private pure returns(uint){
        uint weighted=received*997;
        return weighted*b/(a*1000+weighted);
    }
    function _net(uint value,uint minOut) private pure returns(uint96){
        if(value==0||value<minOut||value>type(uint96).max)revert Minimum();
        return uint96(value);
    }
    function quote(address tokenIn,address tokenOut,uint96 amountIn,uint96 relayFee)
        external view returns(uint swapIn,uint gross,uint fee,uint96 net){
        bool buy=tokenIn==address(0);
        if(buy==(tokenOut==address(0)))revert InvalidRoute();
        if(amountIn==0)revert InvalidAmount();
        address t=buy?tokenOut:tokenIn;
        Pair p=_route(t);
        swapIn=amountIn;
        if(buy)(swapIn,fee)=_afterFees(amountIn,relayFee);
        if(address(p)==address(0)){
            if(buy){
                uint used;
                (gross,,used)=C.quoteBuy(t,swapIn);
                if(used!=swapIn)revert BalanceDelta();
            }else (gross,)=C.quoteSell(t,swapIn);
        }else{
            (uint a,uint b,)=p.getReserves();
            if(p.token0()!=(buy?address(W):t))(a,b)=(b,a);
            gross=_amountOut(swapIn,a,b);
        }
        uint value=gross;
        if(!buy)(value,fee)=_afterFees(gross,relayFee);
        net=_net(value,0);
    }

    function _swap(Pair p,Token input,uint amount) private {
        bool first=p.token0()==address(input);
        (uint a,uint b,)=p.getReserves();
        if(!first)(a,b)=(b,a);
        uint start=input.balanceOf(address(p));
        if(start<a)revert BalanceDelta();
        if(!input.transfer(address(p),amount))revert TransferFailed();
        // 以交易对实收计价。存量捐赠或转账中途重置储备不可当成本单输入。
        uint received=input.balanceOf(address(p))-start;
        (uint x,uint y,)=p.getReserves();
        if(received>amount||(first?x:y)!=a||(first?y:x)!=b)revert BalanceDelta();
        uint out=_amountOut(received,a,b);
        p.swap(first?0:out,first?out:0,address(this),"");
    }
    function _execute(Order calldata o,Pair p,uint a) private returns(uint gross){
        address me=address(this);
        uint start=_balance(o.tokenIn,me);
        uint before=_balance(o.tokenOut,me);
        bool buy=o.tokenIn==address(0);
        if(address(p)==address(0)){
            if(buy)C.buy{value:a}(o.tokenOut,1,me,o.deadline);
            else {
                Token t=Token(o.tokenIn);
                if(!t.approve(address(C),a))revert TransferFailed();
                C.sell(o.tokenIn,a,1,me,o.deadline);
                if(!t.approve(address(C),0))revert TransferFailed();
            }
        }else{
            uint base=W.balanceOf(me);
            if(buy)W.deposit{value:a}();
            _swap(p,buy?W:Token(o.tokenIn),a);
            if(!buy)W.withdraw(W.balanceOf(me)-base);
            if(W.balanceOf(me)!=base)revert BalanceDelta();
        }
        // 曲线在售罄时可能退款，不能把退款无主地留在池中。
        if(_balance(o.tokenIn,me)+a!=start)revert BalanceDelta();
        gross=_balance(o.tokenOut,me)-before;
    }
    function trade(bytes calldata proof,bytes calldata v,Order calldata o,bytes[3] calldata memos)
        external guard returns(uint96 net){
        if(msg.data.length>118000)revert Statement();
        _time(o.deadline,o.executor);
        if((o.tokenIn==address(0))==(o.tokenOut==address(0)))revert InvalidRoute();
        address t=o.tokenIn==address(0)?o.tokenOut:o.tokenIn;
        Pair p=_route(t);
        if(o.triggerKind!=0){
            uint spot=_price(t,p);
            if(o.triggerKind>2||spot==0||(o.triggerKind==1?spot>o.triggerPrice:spot<o.triggerPrice))revert Trigger();
        }
        _spend(proof,v,o.tokenIn,o.amountIn,keccak256(abi.encode(block.chainid,address(this),o,keccak256(abi.encode(memos)))));
        if(_digest(v,36)!=o.partialOut)revert BadPartial();
        _append(_digest(v,28),0,memos[0]);
        _append(_digest(v,32),0,memos[1]);
        bool buy=o.tokenIn==address(0);
        uint swapIn=o.amountIn;
        uint fee;
        if(buy)(swapIn,fee)=_afterFees(swapIn,o.relayFee);
        uint gross=_execute(o,p,swapIn);
        uint value=gross;
        if(!buy)(value,fee)=_afterFees(gross,o.relayFee);
        net=_net(value,o.minOut);
        _append(_coin(o.partialOut,o.tokenOut,net),net,memos[2]);
        _credit(treasury,fee);
        _relay(address(0),o.relayFee);
        emit Fill(o.tokenIn,o.tokenOut,o.amountIn,swapIn,gross,fee,o.relayFee,net);
    }
    function withdraw(bytes calldata proof,bytes calldata v,Exit calldata o) external guard {
        _time(o.deadline,o.executor);
        if(o.relayFee>=o.amount)revert InvalidAmount();
        if(o.token!=address(0)&&address(_route(o.token))==address(0))revert LockedToken();
        _spend(proof,v,o.token,o.amount,keccak256(abi.encode(block.chainid,address(this),o)));
        _append(_digest(v,28),0,o.memos[0]);
        _append(_digest(v,32),0,o.memos[1]);
        _pay(o.token,o.recipient,o.amount-o.relayFee);
        _relay(o.token,o.relayFee);
    }
}
