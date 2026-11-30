const E = require(process.argv[2]);
const S = { machines:[{id:"saw",name:"Банциг",rate:"39",amort:"30"},{id:"cnc",name:"CNC",rate:"85",amort:"30"}], sawMachine:"saw",
  cadRate:"45", camRate:"45", manRate:"25", laborOH:"42", matMarkup:"15", extMarkup:"15", profit:"10", vat:"20", kerf:"0", round:"0",
  materials:[{id:"al",name:"7075",density:"2.81",price:"14",saw:"0.04"}], breaks:"1,5,10" };
const mk = q => ({ qty:String(q), blanks:[{mat:"al",shape:"round",d1:"50",d2:"",len:"",per:"1",saw:true,kg:"1.5",cut:"",priceKg:""}],
  ops:[1,2,3,4].map(()=>({machine:"cnc",setup:"60",cycle:"0"})), cad:"60", cam:"35", manBatch:"10", manPc:"0", ext:[], profit:"", ship:"10", vat:"", matSeparate:false });
let r = E.calcAll(mk(1), S);
console.log("Q1 total", r.total.toFixed(4), "expect 642.4248");
r = E.calcAll(mk(2), S);
console.log("Q2 total", r.total.toFixed(4), "Excel 668.9898 (diff = 2nd saw cut 1.69*1.1=1.859)", (r.total-668.989833).toFixed(4));
// weight check: Ø50 x 100 mm 7075 -> pi*25^2*100*2.81/1e6 = 0.5518 kg
const b = E.blankCalc({mat:"al",shape:"round",d1:"50",len:"100",per:"1",saw:true,kg:"",cut:""}, S);
console.log("kg", b.kg.toFixed(4), "cut", b.cut);
const S2 = {...S, kerf:"2", round:"0.5"}; const C2 = mk(10); C2.matSeparate=true;
r = E.calcAll(C2, S2); console.log("split", r.offerPc, r.offerMat, r.offerTotal, r.total.toFixed(2));
console.log(E.priceBreaks(C2,S2));
