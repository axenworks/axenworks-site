/* Axencraft shop: one basket shared by Print Studio and Grow Studio.
   The basket lives in this browser only (localStorage). Prices always come from
   shop/catalog.json, and the checkout re-checks every price on the server. */
(function(){
  var FN='https://cvkgnrrskoptdtojcwvz.supabase.co/functions/v1';
  var KEY='axc-basket';
  var shut=null; /* why the shop is closed, or null when it's open */
  var catalog=null,loading=null,byId={},listeners=[];

  function money(p){return '£'+(p/100).toFixed(2)}
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
  function read(){try{var v=JSON.parse(localStorage.getItem(KEY)||'[]');return Array.isArray(v)?v:[]}catch(_){return []}}
  function write(v){try{localStorage.setItem(KEY,JSON.stringify(v))}catch(_){}listeners.forEach(function(f){f()})}

  /* Shown materials and colours from the admin's list (public read). null if it can't be read: catalog.json is used. */
  var SB='https://cvkgnrrskoptdtojcwvz.supabase.co/rest/v1/',ANON='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN2a2ducnJza29wdGR0b2pjd3Z6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE4MTE2OTksImV4cCI6MjEwNzM4NzY5OX0.WsI6YpOpyd6q4wTV0q5FJzbjs0K3qnDTL4FNhfcbwNg';
  function get(t,q){return fetch(SB+t+'?'+q,{headers:{apikey:ANON,Authorization:'Bearer '+ANON}}).then(function(r){if(!r.ok)throw new Error(r.status);return r.json()})}
  /* Holiday mode or paused orders. If this can't be read the shop shows as open, and checkout checks again. */
  function status(){
    return fetch(SB+'rpc/public_shop_status',{method:'POST',headers:{apikey:ANON,Authorization:'Bearer '+ANON,'Content-Type':'application/json'},body:'{}'})
      .then(function(r){return r.ok?r.json():null}).then(function(s){
        if(!s)return;
        var d=new Date(),today=d.toISOString().slice(0,10),back=/^\d{4}-\d\d-\d\d$/.test(s.back||'')?s.back:null;
        if(s.holiday&&(!back||today<back))shut='We\u2019re on a short break, so we\u2019re not taking orders'+(back?' until '+new Date(back+'T12:00:00').toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long'}):' right now')+'. Your basket is saved.';
        else if(s.open===false)shut='We\u2019ve paused new orders for a few days while we catch up. Your basket is saved.';
        if(!shut)return;
        if(document.body.hasAttribute('data-shopbar')&&!document.querySelector('.shop-shut')){
          var n=document.createElement('p');n.className='shop-shut';n.setAttribute('role','status');n.textContent=shut;
          var m=document.querySelector('main')||document.body;m.insertBefore(n,m.firstChild);
        }
        render();
      }).catch(function(){});
  }
  /* These two mirror supabase/functions/_shared/stock.ts. The checkout works the answer out again. */
  function stock(m,c){
    var both=[m,c],w=both.filter(function(x){return x.status==='on_order'}).map(function(x){return +x.extra_days||7});
    if(both.some(function(x){return x.status==='unavailable'}))return {status:'unavailable',extra:0};
    return w.length?{status:'on_order',extra:Math.max.apply(null,w)}:{status:'available',extra:0};
  }
  function withProducts(cat,products,styles){
    var known={},by=function(a,b){return a.sort-b.sort};
    cat.print.categories.forEach(function(g){g.items.forEach(function(i){known[i.id]=i})});cat.grow.items.forEach(function(i){known[i.id]=i});
    function item(r){
      var k=known[r.id]||{},o=Object.assign({},k,{id:r.id,name:r.name,desc:r.description||'',size:r.size||'',price:r.price_pence});
      delete o.was;delete o.pack;if(r.was_pence)o.was=r.was_pence;if(r.pack)o.pack=r.pack;if(r.photo)o.photo=r.photo;if(!known[r.id])o.added=true;
      if(r.studio==='grow'){o.type=r.category;if(!k.options)o.options=r.category==='kit'||r.category==='set'?['style','colour','seed']:r.category==='pot'?['style','colour']:['colour']}
      return o;
    }
    products=products.slice().sort(by);
    cat.print.categories=cat.print.categories.map(function(g){return Object.assign({},g,{items:products.filter(function(r){return r.studio==='print'&&r.category===g.id}).map(item)})}).filter(function(g){return g.items.length});
    cat.grow.items=products.filter(function(r){return r.studio==='grow'}).map(item);
    if(styles.length)cat.grow.styles=styles.slice().sort(by).map(function(s){return {id:s.id,name:s.name,extra:s.extra_pence}});
    return cat;
  }
  /* Products and prices from the admin's list. null if it can't be read: catalog.json is used, and checkout re-checks. */
  function products(){
    var t=new Promise(function(res){setTimeout(function(){res(null)},4000)});
    return Promise.race([t,Promise.all([get('shop_products','select=*&shown=is.true'),get('shop_pot_styles','select=*&shown=is.true')])]).then(function(r){return r&&r[0].length?r:null}).catch(function(){return null});
  }
  function options(){
    var t=new Promise(function(res){setTimeout(function(){res(null)},4000)});
    return Promise.race([t,Promise.all([get('shop_materials','select=*&order=sort'),get('shop_colours','select=*&order=sort')]).then(function(r){
      var mats={};r[0].forEach(function(m){mats[m.id]=m});
      var cols=r[1].filter(function(x){return mats[x.material_id]}).sort(function(a,b){return (mats[a.material_id].sort-mats[b.material_id].sort)||(a.sort-b.sort)})
        .map(function(x){var s=stock(mats[x.material_id],x);return {id:x.id,name:x.name,hex:x.hex,material:x.material_id,materialName:mats[x.material_id].name,status:s.status,extra:s.extra}});
      return cols.length?{materials:r[0],colours:cols}:null;
    })]).catch(function(){return null});
  }
  function load(){
    if(catalog)return Promise.resolve(catalog);
    if(loading)return loading;
    loading=Promise.all([fetch('shop/catalog.json',{cache:'no-cache'}).then(function(r){if(!r.ok)throw new Error(r.status);return r.json()}),options(),products()]).then(function(res){
      var c=res[0],o=res[1];
      /* Materials and colours are managed in the admin. The printed renders exist only for the original colours. */
      c.renders={};c.colours.forEach(function(x){c.renders[x.id]=1});
      if(o){c.materials=o.materials;c.colours=o.colours}
      if(res[2])withProducts(c,res[2][0],res[2][1]);
      catalog=c;
      setTimeout(function(){var v=read(),ok=v.filter(function(l){return byId[l.id]});if(ok.length!==v.length)write(ok)},0); /* drop things no longer sold */
      c.print.categories.forEach(function(g){g.items.forEach(function(it){byId[it.id]=Object.assign({studio:'print',options:['colour']},it)})});
      c.grow.items.forEach(function(it){byId[it.id]=Object.assign({studio:'grow'},it)});
      return c;
    });
    return loading;
  }
  function optName(kind,id){
    var list=kind==='colour'?catalog.colours:kind==='style'?catalog.grow.styles:kind==='seed'?catalog.grow.seeds:[];
    for(var i=0;i<list.length;i++)if(list[i].id===id)return kind==='colour'&&list[i].materialName?list[i].name+' '+list[i].materialName:list[i].name;
    return kind==='colour'?'This colour is no longer available. Remove it and add it again':id;
  }
  function describe(line){
    var it=byId[line.id];if(!it)return '';
    return (it.options||[]).map(function(k){return line.opts&&line.opts[k]?optName(k,line.opts[k]):''}).filter(Boolean)
      .concat(it.pack?[it.pack]:[]).join(' · ');
  }
  function colourHex(id){var c=(catalog.colours||[]).filter(function(x){return x.id===id})[0];return c?c.hex:null}
  function byId2(list,id){return (list||[]).filter(function(x){return x.id===id})[0]}
  function priceOf(l){var it=byId[l.id],s=it&&(it.options||[]).indexOf('style')>-1?byId2(catalog.grow.styles,l.opts&&l.opts.style):null;return it?it.price+(s&&s.extra?s.extra*(it.pots||1):0):0}
  function lineStock(l){var c=l.opts&&l.opts.colour?byId2(catalog.colours,l.opts.colour):null;return {status:c&&c.status||'available',extra:c&&c.extra||0}}
  function waitFor(lines){return lines.reduce(function(n,l){return Math.max(n,lineStock(l).extra)},0)}
  function sameLine(a,b){return a.id===b.id&&JSON.stringify(a.opts||{})===JSON.stringify(b.opts||{})}

  var basket={
    money:money,load:load,price:priceOf,
    item:function(id){return byId[id]},
    lines:function(){return read().filter(function(l){return !catalog||byId[l.id]})},
    count:function(){return read().reduce(function(n,l){return n+l.qty},0)},
    /* fx: {from: element tapped, quiet: true to skip the message} */
    add:function(id,opts,qty,fx){
      var v=read(),line={id:id,opts:opts||{},qty:qty||1},hit=null;
      v.forEach(function(l){if(sameLine(l,line))hit=l});
      if(hit)hit.qty=Math.min(20,hit.qty+line.qty);else v.push(line);
      write(v);
      fx=fx||{};
      var FX=window.AXC_FX,it=byId[id];
      if(FX&&it){
        FX.fly(fx.from,line.opts.colour&&catalog?colourHex(line.opts.colour):null);
        if(!fx.quiet)FX.toast('Added to your basket',it.name+(describe(line)?', '+describe(line):''),{label:'View basket',run:openDrawer});
      }
    },
    setQty:function(i,q){var v=read();if(!v[i])return;if(q<1)v.splice(i,1);else v[i].qty=Math.min(20,q);write(v)},
    clear:function(){write([])},
    onChange:function(f){listeners.push(f)},
    describe:describe,
    open:function(){openDrawer()},
  };
  /* The latest day an order placed today leaves us: today plus the dispatch days, moved
     earlier (never later) off Sundays and the Christmas and New Year bank holidays. */
  basket.leavesBy=function(days){
    var d=new Date();d.setHours(12,0,0,0);d.setDate(d.getDate()+(+days||7));
    for(var i=0;i<4;i++){var md=(d.getMonth()+1)+'-'+d.getDate();if(d.getDay()===0||md==='12-25'||md==='12-26'||md==='1-1')d.setDate(d.getDate()-1);else break}
    return d.toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long'});
  };
  window.AXC_BASKET=basket;

  /* What to suggest beside a grow kit: matching pots first, then a tray and dome. */
  function suggestions(lines){
    if(!catalog)return [];
    var out=[],seen={};
    function has(id){return lines.some(function(l){return l.id===id})}
    lines.forEach(function(l){
      var it=byId[l.id];if(!it||(it.type!=='kit'&&it.type!=='set'))return;
      var style=l.opts.style,colour=l.opts.colour;
      ['pot_5','pot_7_5','pot_10'].forEach(function(pid){
        var opts={style:style,colour:colour},k=pid+style+colour;
        if(seen[k]||lines.some(function(x){return x.id===pid&&x.opts.style===style&&x.opts.colour===colour}))return;
        seen[k]=1;out.push({id:pid,opts:opts,why:'Matches your kit'});
      });
      if(it.type==='kit'){
        if(!has('tray')&&!seen.tray){seen.tray=1;out.push({id:'tray',opts:{colour:colour},why:'Stops water marks'})}
        if(!has('dome')&&!seen.dome){seen.dome=1;out.push({id:'dome',opts:{},why:'Helps seeds sprout'})}
      }
    });
    return out.slice(0,4);
  }
  basket.suggestions=suggestions;

  /* ---------- the drawer ---------- */
  var dr,listEl,sugEl,totEl,msgEl,goBtn,lastFocus;
  function build(){
    if(dr)return;
    dr=document.createElement('div');dr.className='bk';dr.hidden=true;
    dr.innerHTML='<div class="bk-shade" data-close></div>'+
      '<aside class="bk-panel" role="dialog" aria-modal="true" aria-labelledby="bk-title">'+
      '<div class="bk-head"><h2 id="bk-title">Your basket</h2><button type="button" class="bk-x" data-close aria-label="Close basket">×</button></div>'+
      '<div class="bk-body"><ul class="bk-list" id="bk-list"></ul><div class="bk-sug" id="bk-sug"></div></div>'+
      '<div class="bk-foot"><div id="bk-tot"></div>'+
      '<button type="button" class="bk-go" id="bk-go">Go to secure checkout</button>'+
      '<p class="bk-small" id="bk-msg" role="status"></p></div></aside>';
    document.body.appendChild(dr);
    listEl=dr.querySelector('#bk-list');sugEl=dr.querySelector('#bk-sug');totEl=dr.querySelector('#bk-tot');
    msgEl=dr.querySelector('#bk-msg');goBtn=dr.querySelector('#bk-go');
    dr.addEventListener('click',function(e){if(e.target.closest('[data-close]'))closeDrawer()});
    dr.addEventListener('keydown',function(e){
      if(e.key==='Escape')closeDrawer();
      if(e.key==='Tab'){
        var f=dr.querySelectorAll('button:not([disabled]),a[href]');if(!f.length)return;
        var a=f[0],z=f[f.length-1];
        if(e.shiftKey&&document.activeElement===a){e.preventDefault();z.focus()}
        else if(!e.shiftKey&&document.activeElement===z){e.preventDefault();a.focus()}
      }
    });
    goBtn.onclick=checkout;
  }
  function render(){
    if(!dr||!catalog)return;
    var lines=read(),sub=0;
    if(!lines.length){
      listEl.innerHTML='<li class="bk-empty"><b>Your basket is empty</b><span>Pick something from one of the studios and it will appear here.</span>'+
        '<a href="print.html">Shop Print Studio</a><a href="grow.html">Build a grow kit</a></li>';
    }else listEl.innerHTML=lines.map(function(l,i){
      var it=byId[l.id];if(!it)return '';
      var each=priceOf(l),sk=lineStock(l);sub+=each*l.qty;
      var hx=l.opts&&l.opts.colour?colourHex(l.opts.colour):null;
      return '<li class="bk-line">'+(hx?'<i class="bk-dot" style="--c:'+hx+'" aria-hidden="true"></i>':'<i class="bk-dot none" aria-hidden="true"></i>')+'<div><b>'+esc(it.name)+'</b><span>'+esc(describe(l))+'</span>'+(sk.status==='unavailable'?'<span class="bk-warn">This colour has run out. Remove it and choose another.</span>':sk.extra?'<span class="bk-wait">On order: adds up to '+sk.extra+' days</span>':'')+'</div>'+
        '<div class="bk-qty"><button type="button" data-q="'+i+'" data-d="-1" aria-label="One fewer '+esc(it.name)+'">−</button>'+
        '<output aria-label="Quantity">'+l.qty+'</output>'+
        '<button type="button" data-q="'+i+'" data-d="1" aria-label="One more '+esc(it.name)+'">+</button></div>'+
        '<b class="bk-price">'+money(each*l.qty)+'</b></li>';
    }).join('');
    listEl.querySelectorAll('[data-q]').forEach(function(b){b.onclick=function(){
      var i=+b.dataset.q,v=read();basket.setQty(i,v[i].qty+(+b.dataset.d));
    }});
    var sug=suggestions(lines);
    sugEl.innerHTML=sug.length?'<h3>Goes well with your kit</h3><ul>'+sug.map(function(s,i){
      var it=byId[s.id];
      return '<li><div><b>'+esc(it.name)+'</b><span>'+esc(describe(s))+' · '+esc(s.why)+'</span></div>'+
        '<button type="button" data-s="'+i+'">Add '+money(priceOf(s))+'</button></li>';
    }).join('')+'</ul>':'';
    sugEl.querySelectorAll('[data-s]').forEach(function(b){b.onclick=function(){var s=sug[+b.dataset.s];basket.add(s.id,s.opts,1)}});
    var post=lines.length?postageFor(sub):0,free=freeOver(),gap=free?free-sub:0;
    totEl.innerHTML=lines.length?'<dl class="bk-sum"><dt>Items</dt><dd>'+money(sub)+'</dd><dt>Postage ('+esc(catalog.postage.name)+')</dt><dd>'+(post?money(post):'Free')+'</dd>'+
      '<dt class="bk-total">Total</dt><dd class="bk-total">'+money(sub+post)+'</dd></dl>'+
      (gap>0?'<p class="bk-free">Add '+money(gap)+' more for free postage.</p>':(free?'<p class="bk-free">You\u2019ve got free postage.</p>':''))+'<p class="bk-small">Made to order in Devon. Order today and it leaves us by <b>'+basket.leavesBy((+catalog.dispatchDays||7)+waitFor(lines))+'</b>'+(waitFor(lines)?' (a colour in your basket is on order, so this takes longer than usual)':'')+', then 2 to 3 working days to arrive. UK only. You\u2019ll add your delivery address and pay on the next page.</p>':'';
    goBtn.hidden=!lines.length;goBtn.disabled=!!shut;if(shut&&lines.length)msgEl.textContent=shut;
  }
  /* Same rule as the checkout (supabase/functions/_shared/growth.ts postageFor). */
  function freeOver(){var f=+(catalog&&catalog.postage.free_over_pence);return f>0?f:0}
  function postageFor(sub){var f=freeOver();return f&&sub>=f?0:catalog.postage.pence}
  var bar;
  function shopbar(){
    if(!document.body.hasAttribute('data-shopbar'))return;
    if(!bar){
      bar=document.createElement('div');bar.className='shopbar';
      bar.innerHTML='<div class="sb-t"><b></b><span></span></div><button type="button">View basket</button>';
      bar.querySelector('button').onclick=openDrawer;document.body.appendChild(bar);
    }
    var n=basket.count(),on=n>0&&catalog;
    bar.classList.toggle('on',!!on);document.body.classList.toggle('has-shopbar',!!on);
    bar.setAttribute('aria-hidden',on?'false':'true');bar.querySelector('button').tabIndex=on?0:-1;
    if(!on)return;
    var sub=read().reduce(function(t,l){var it=byId[l.id];return t+(it?priceOf(l)*l.qty:0)},0);
    bar.querySelector('b').textContent=n+(n===1?' item':' items')+' \u00b7 '+money(sub);
    var fp=freeOver();bar.querySelector('span').textContent=postageFor(sub)?(fp?money(fp-sub)+' more for free postage':'Plus '+money(catalog.postage.pence)+' postage'):'Free postage';
  }
  function badge(){
    shopbar();
    var n=basket.count();
    document.querySelectorAll('[data-basket]').forEach(function(b){
      var c=b.querySelector('.bk-count');if(c)c.textContent=n;
      b.setAttribute('aria-label','Basket, '+n+(n===1?' item':' items'));
    });
  }
  function openDrawer(){
    build();lastFocus=document.activeElement;
    load().then(render);dr.hidden=false;document.documentElement.classList.add('bk-on');
    setTimeout(function(){dr.querySelector('.bk-x').focus()},20);
  }
  function closeDrawer(){
    if(!dr)return;dr.hidden=true;document.documentElement.classList.remove('bk-on');
    if(lastFocus&&lastFocus.focus)lastFocus.focus();
  }
  function checkout(){
    var lines=read();if(!lines.length||shut)return;
    goBtn.disabled=true;msgEl.textContent='Opening secure checkout...';
    fetch(FN+'/shop-checkout',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({items:lines.map(function(l){return {id:l.id,qty:l.qty,opts:l.opts}}),
        expect:catalog?{subtotal:lines.reduce(function(t,l){return t+priceOf(l)*l.qty},0),days:(+catalog.dispatchDays||7)+waitFor(lines)}:undefined})})
    .then(function(r){return r.json().then(function(j){if(!r.ok||!j.url)throw new Error(j.error||'');return j})})
    .then(function(j){location.href=j.url})
    .catch(function(e){msgEl.textContent=(e instanceof TypeError||!e.message)?'We couldn’t reach checkout. Check your connection and try again. Your basket is saved.':e.message;goBtn.disabled=false});
  }

  basket.onChange(function(){badge();render()});
  window.addEventListener('storage',function(e){if(e.key===KEY){badge();render()}});
  document.addEventListener('click',function(e){var b=e.target.closest('[data-basket]');if(b){e.preventDefault();openDrawer()}});
  function leaves(){if(!catalog)return;var t=basket.leavesBy(catalog.dispatchDays);document.querySelectorAll('[data-leaves]').forEach(function(e){e.textContent=t;var w=e.closest('[data-leaves-line]');if(w)w.hidden=false})}
  /* Product details for search engines, built from the price list so they never go stale. */
  function ld(){
    var kind=document.body.getAttribute('data-ld');if(!kind||!catalog||document.getElementById('ld-shop'))return;
    var site=location.origin+'/',list=kind==='print'?[].concat.apply([],catalog.print.categories.map(function(g){return g.items})):catalog.grow.items;
    var prod=function(it){return {'@type':'Product',name:it.name,description:it.desc||'',sku:it.id,brand:{'@type':'Brand',name:'Axencraft'},
      image:kind==='print'?(it.photo||(it.added?site+'og/print.png':site+'print/'+it.id+'-solo-orange.webp')):site+'og/grow.png',
      offers:{'@type':'Offer',price:(it.price/100).toFixed(2),priceCurrency:'GBP',availability:'https://schema.org/MadeToOrder',url:site+kind+'.html',
        shippingDetails:{'@type':'OfferShippingDetails',shippingDestination:{'@type':'DefinedRegion',addressCountry:'GB'},shippingRate:{'@type':'MonetaryAmount',value:(catalog.postage.pence/100).toFixed(2),currency:'GBP'}}}}};
    var s=document.createElement('script');s.type='application/ld+json';s.id='ld-shop';
    s.textContent=JSON.stringify({'@context':'https://schema.org','@type':'ItemList',itemListElement:list.map(function(it,i){return {'@type':'ListItem',position:i+1,item:prod(it)}})});
    document.head.appendChild(s);
  }
  function ready(){status();try{if(sessionStorage.getItem('axc-open')){sessionStorage.removeItem('axc-open');openDrawer()}}catch(_){}
    badge();load().then(function(){badge();leaves();ld()}).catch(function(){})}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ready);else ready();
})();
