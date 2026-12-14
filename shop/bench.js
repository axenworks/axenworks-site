/* "On the printer now": a live note filled from the print tracker (bench function).
   Only shown while something from the shop is printing; otherwise the space stays hidden. */
(function(){
  var FN='https://cvkgnrrskoptdtojcwvz.supabase.co/functions/v1/bench';
  var spots=document.querySelectorAll('[data-bench]');if(!spots.length||!window.fetch)return;
  fetch(FN).then(function(r){return r.ok?r.json():null}).then(function(d){
    var j=d&&d.printing&&d.printing[0];if(!j||!j.name)return;
    var what=j.name+(j.colour?', in '+j.colour.toLowerCase():'');
    spots.forEach(function(el){
      el.textContent='';var dot=document.createElement('i');dot.setAttribute('aria-hidden','true');
      var b=document.createElement('b');b.textContent='On the printer now: ';
      var t=document.createElement('span');t.appendChild(b);t.appendChild(document.createTextNode(what));
      el.appendChild(dot);el.appendChild(t);el.hidden=false;
    });
  }).catch(function(){});
})();
