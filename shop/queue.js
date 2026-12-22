/* Print queue, packing slips and the Royal Mail file for admin-orders.html.
   Pure functions first, so they can be tested in Node. */
(function(root){
  var DAY=864e5;
  function dueDate(o){return new Date(new Date(o.paid_at||o.created_at).getTime()+(o.dispatch_days||7)*DAY)}
  /* The colour part of a line, e.g. "Orange PETG" from "Classic · Orange PETG · Sweet basil". */
  function colourOf(line,names){
    var id=line.opts&&line.opts.colour;if(!id)return 'No colour (clear or ready made)';
    if(names&&names[id])return names[id];
    var hit=String(line.details||'').split(' · ').filter(function(p){return p.toLowerCase().indexOf(String(id).split('-')[0])>-1})[0];
    return hit||id;
  }
  /* Everything still to print, grouped by colour so one spool does several jobs. Most urgent colour first. */
  function buildQueue(orders,names){
    var groups={};
    orders.forEach(function(o){
      if(o.status!=='paid'&&o.status!=='printing')return;
      var made=o.made||[];
      o.items.forEach(function(l,i){
        var g=colourOf(l,names),due=dueDate(o);
        (groups[g]=groups[g]||{colour:g,id:l.opts&&l.opts.colour||null,jobs:[],due:due,left:0}).jobs.push(
          {order:o.id,ref:o.ref,line:i,qty:l.qty,name:l.name,details:String(l.details||''),due:due,done:made.indexOf(i)>-1});
        var G=groups[g];if(made.indexOf(i)<0){G.left+=l.qty;if(due<G.due||!G.open)G.due=due;G.open=true}
      });
    });
    return Object.keys(groups).map(function(k){var g=groups[k];g.jobs.sort(function(a,b){return a.done-b.done||a.due-b.due||a.name.localeCompare(b.name)});return g})
      .filter(function(g){return g.left>0}).sort(function(a,b){return a.due-b.due});
  }
  function allMade(o){return o.items.every(function(_,i){return (o.made||[]).indexOf(i)>-1})}
  /* One cell: quoted when needed, and never read as a formula by a spreadsheet. */
  function cell(v){v=String(v==null?'':v).replace(/[\r\n]+/g,' ');if(/^[=+\-@\t]/.test(v))v="'"+v;return /[",]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v}
  var HEAD=['Order reference','Date','Full name','Address line 1','Address line 2','City','County','Postcode','Country','Email address','Order contents','Subtotal','Shipping cost','Total'];
  function royalMail(orders){
    return [HEAD].concat(orders.map(function(o){
      var a=o.address||{},p=function(n){return (n/100).toFixed(2)};
      return [o.ref,new Date(o.paid_at||o.created_at).toISOString().slice(0,10),o.name,a.line1,a.line2,a.city,a.state,a.postal_code,'GB',o.email,
        o.items.map(function(i){return i.qty+' x '+i.name}).join('; '),p(o.subtotal_pence),p(o.postage_pence),p(o.total_pence)];
    })).map(function(r){return r.map(cell).join(',')}).join('\r\n')+'\r\n';
  }
  var api={buildQueue:buildQueue,allMade:allMade,royalMail:royalMail,dueDate:dueDate,cell:cell};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.AXC_QUEUE=api;
})(this);
