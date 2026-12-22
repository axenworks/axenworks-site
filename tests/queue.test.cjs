const test=require('node:test'),assert=require('node:assert');const Q=require('../shop/queue.js');
const o=(x)=>Object.assign({id:'1',ref:'AX-AAAAAA',status:'paid',paid_at:'2026-12-20T10:00:00Z',dispatch_days:7,made:[],name:'Jo Smith',email:'jo@example.com',subtotal_pence:1000,postage_pence:399,total_pence:1399,address:{line1:'1 High St, Flat 2',city:'Exeter',postal_code:'EX1 1AA'},items:[{qty:2,name:'Socket rail',details:'Orange PETG',opts:{colour:'orange'}},{qty:1,name:'Dome',details:'',opts:{}}]},x);
test('groups by colour, most urgent first, across orders',()=>{
  const q=Q.buildQueue([o(),o({id:'2',ref:'AX-BBBBBB',paid_at:'2026-12-18T10:00:00Z',items:[{qty:1,name:'Pot',details:'Classic · Blue PETG',opts:{colour:'blue'}},{qty:3,name:'Hook',details:'Orange PETG',opts:{colour:'orange'}}]})]);
  assert.equal(q.length,3);assert.equal(q.find(g=>g.id==='orange').left,5);
  assert.equal(q[q.length-1].id,null);assert.equal(q.find(g=>g.id==='orange').jobs[0].ref,'AX-BBBBBB');
});
test('printed lines drop out, and a finished colour disappears',()=>{
  const q=Q.buildQueue([o({made:[0]})]);assert.deepEqual(q.map(g=>g.id),[null]);
  assert.equal(Q.allMade(o({made:[0]})),false);assert.equal(Q.allMade(o({made:[0,1]})),true);
});
test('dispatched and cancelled orders are not in the queue',()=>assert.equal(Q.buildQueue([o({status:'dispatched'}),o({status:'cancelled'})]).length,0));
test('a colour on order moves the due date',()=>assert.equal(Q.dueDate(o({dispatch_days:17})).toISOString().slice(0,10),'2027-01-06'));
test('postage file quotes commas and blocks formulas',()=>{
  const row=Q.royalMail([o({name:'=HYPERLINK("x")'})]).split('\r\n')[1];
  assert.match(row,/"1 High St, Flat 2"/);assert.match(row,/"'=HYPERLINK\(""x""\)"/);assert.match(row,/,10\.00,3\.99,13\.99$/);
});
