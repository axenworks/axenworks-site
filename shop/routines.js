/* When is a routine due again? Works in the browser (window.AXC_ROUTINES) and in Node tests. Weeks start on Monday. */
(function(root){
  function p(n){return (n<10?'0':'')+n}
  function day(d){return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())}
  function start(every,now){
    var y=now.getFullYear(),m=now.getMonth(),d=now.getDate();
    if(every==='day')return new Date(y,m,d);
    if(every==='week')return new Date(y,m,d-((now.getDay()+6)%7));
    if(every==='month')return new Date(y,m,1);
    if(every==='quarter')return new Date(y,m-m%3,1);
    return null;
  }
  /* Yearly jobs come back 11 months after they were last done, which leaves a month to do them. */
  function isDue(r,now){
    if(!r.last_done)return true;
    if(r.every==='year'){var q=r.last_done.split('-');return now>=new Date(+q[0],+q[1]-1+11,+q[2])}
    return r.last_done<day(start(r.every,now));
  }
  var api={isDue:isDue,day:day};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.AXC_ROUTINES=api;
})(this);
