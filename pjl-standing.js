/* ============================================================================
   pjl-standing.js - where a member stands: strikes, pauses, today's limits (M1 b6-1, v2: b6-2, v3: b6-4, v4: b6-5)
   Used by DecisionRoom and GutCheck, the two pages where a member can write.
   The page tells it the answer it already gets today, "is the moderator on?"
   (pjl_mod_is_on). While that is "no" this script asks the database nothing,
   shows nothing, stores nothing and adds nothing to the page.
   While it is "yes" it asks where the member stands (pjl_hello at most once in
   12 hours, otherwise pjl_my_standing) and draws everything from that answer:
   - one line in each of the four forms (case, reply, call, dilemma)
   - "How strikes work", the paused, the read-only and the upgrade window.
   - v2: at a stop the post buttons of DecisionRoom look grey (a tap still tells why), and a
     read-only account sees its message instead of the reply form.
   - v3: the same for GutCheck. With no call left, or read-only, the call card says it above the options, before anything is picked.
   - v4: the admin's own words for a pause (262), and a day on which too many checks ended without a post (275).
   No window opens by itself. The free plan's counts carry an offer to upgrade.
   A paused or read-only member never sees the upgrade.
   The database decides (812): this script only shows what it says.
============================================================================ */
(function(){
  'use strict';
  var SB=null, uid=null, on=false, ST=null, askedAt=0, busy=false, again=false, watch=null, timer=null, auth=null, styled=false, waiting=[];
  var HELLO_KEY='pmgutcheck_hello', HELLO_EVERY=12*3600*1000, PRO_SHOWS_LAST=5;
  var KINDS={ 'case':['case','cases'], reply:['reply','replies'], vote:['call','calls'], dilemma:['dilemma','dilemmas'] };

  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function n(v, one, many){ return v+' '+(v===1?one:many); }
  function two(x){ return (x<10?'0':'')+x; }
  function clock(d){ return two(d.getHours())+':'+two(d.getMinutes()); }
  function dayOf(d){ return ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getMonth()]+' '+d.getDate(); }
  function when(iso){ var d=new Date(iso); return isNaN(d)?'':dayOf(d)+' at '+clock(d); }
  /* when the day's numbers come back, in the member's own time: nearly always midnight */
  function back(iso){ var d=new Date(iso), now=new Date(); if(isNaN(d)||(d.getHours()===0&&d.getMinutes()===0)) return 'midnight';
    return clock(d)+(d.getDate()===now.getDate()?'':' on '+dayOf(d)); }

  /* ---------- asking ---------- */
  function rpc(fn, args){ return new Promise(function(done){ try{ SB.rpc(fn, args).then(function(r){ done(r&&!r.error?r.data:null); }, function(){ done(null); }); }catch(e){ done(null); } }); }
  function store(k, v){ try{ if(v===undefined) return JSON.parse(localStorage.getItem(k)); localStorage.setItem(k, JSON.stringify(v)); }catch(e){} return null; }
  /* the browser's own random label. GutCheck has made one for every visitor since long before; the same one is used here */
  function device(){ var g=store('pmgutcheck_v1')||{}; if(!g.device){ g.device='d_'+Math.random().toString(36).slice(2)+Date.now().toString(36); store('pmgutcheck_v1', g); } return g.device; }
  function zone(){ try{ return Intl.DateTimeFormat().resolvedOptions().timeZone||null; }catch(e){ return null; } }
  /* type, system, screen, language, time zone. No version number: it changes every few weeks */
  function traits(){ var u=navigator.userAgent||'', s=window.screen||{}, a=Math.max(s.width||0,s.height||0), b=Math.min(s.width||0,s.height||0);
    var type=/Edg/.test(u)?'Edge':/OPR\//.test(u)?'Opera':/Firefox|FxiOS/.test(u)?'Firefox':/Chrome|CriOS/.test(u)?'Chrome':/Safari/.test(u)?'Safari':'Other';
    var sys=/iPhone/.test(u)?'iPhone':/iPad/.test(u)?'iPad':/Android/.test(u)?'Android':/CrOS/.test(u)?'ChromeOS':/Windows/.test(u)?'Windows':/Mac/.test(u)?'Mac':/Linux/.test(u)?'Linux':'Other';
    return [type, sys, a+'x'+b, navigator.language||'', zone()||''].join(' ').trim(); }
  function ask(){
    if(!on||!SB) return;
    if(busy){ again=true; return; }
    busy=true; again=false;
    var who=uid, z=zone(), h=store(HELLO_KEY), due=!h||h.u!==who||h.z!==z||!(Date.now()-h.t<HELLO_EVERY)||h.t>Date.now();
    (due?rpc('pjl_hello',{ p_time_zone:z, p_device:device(), p_traits:traits() }):rpc('pjl_my_standing')).then(function(d){
      busy=false; if(!on||who!==uid){ told(); return; }
      if(d&&d.ok===true){
        if(due) store(HELLO_KEY,{ u:who, z:z, t:Date.now() });
        if(!d.moderator_on&&!d.limits_on){ stop(); return; }   /* switched off meanwhile */
        ST=d; askedAt=Date.now(); plan(); draw(); news();
      }
      if(again) ask(); else told();
    });
  }
  function told(){ var w=waiting; waiting=[]; w.forEach(function(f){ f(); }); }
  function news(){ var f=window.pjlStanding&&pjlStanding.changed; if(f) try{ f(); }catch(e){} }   /* v3: the page draws its own boxes from the same answer */
  /* v2: the moderator's answer does not say whether a refusal was a strike, the database counts them. So the page keeps
     where the member stood before a check (mark) and asks what changed after it (since). A double tap, a duplicate or the
     admin therefore never reads "registered just now". No answer within 2.5 seconds: nothing is claimed */
  function mark(){ return ST?{ u:uid, n:ST.strikes, s:ST.state }:null; }
  function since(was){ return new Promise(function(done){
    var t=null, over=function(){ clearTimeout(t); var r={ strike:false, paused:false, readOnly:false };
      if(ST&&was&&was.u===uid&&was.s==='ok'){ r.paused=ST.state==='paused'; r.readOnly=ST.state==='banned'; r.strike=r.paused||r.readOnly||(ST.state==='ok'&&ST.strikes>was.n); }
      done(r); };
    if(!on||!SB){ over(); return; }
    t=setTimeout(over,2500); waiting.push(over); if(!busy) ask(); }); }
  /* ask once more when the day starts again or the pause ends */
  function plan(){ clearTimeout(timer); if(!ST) return;
    var t=[ST.resets_at, ST.paused_until].map(function(x){ return x?new Date(x).getTime()-Date.now():NaN; }).filter(function(x){ return x>-60000; });
    if(t.length) timer=setTimeout(ask, Math.min(Math.max(Math.min.apply(null,t)+2000, 30000), 86400000)); }
  function seen(){ if(on&&document.visibilityState==='visible'&&Date.now()-askedAt>60000) ask(); }
  function start(){
    if(watch) return;
    watch=new MutationObserver(draw); watch.observe(document.body,{ childList:true, subtree:true });   /* the forms are rebuilt often: the line goes back in before they are painted */
    document.addEventListener('visibilitychange', seen);
    try{ auth=SB.auth.onAuthStateChange(function(e, s){ var now=s&&s.user?s.user.id:null; if(on&&now!==uid) stop(); }); auth=auth&&auth.data&&auth.data.subscription; }catch(e){ auth=null; }
  }
  function stop(){
    if(!on&&!watch) return;
    on=false; ST=null; uid=null; clearTimeout(timer); if(watch){ watch.disconnect(); watch=null; }
    document.removeEventListener('visibilitychange', seen); try{ if(auth) auth.unsubscribe(); }catch(e){} auth=null;
    [].slice.call(document.querySelectorAll('.pjl-line')).forEach(function(e){ e.parentNode.removeChild(e); }); grey(); shut(); told(); news();
  }
  /* the page calls this with the answer to its own question, "is the moderator on?" */
  function heard(isOn, client, user){
    if(!isOn||!client||!user){ stop(); return; }
    if(on&&uid!==user.id) stop();
    SB=client; uid=user.id; on=true; start(); ask();
  }

  /* ---------- what the answer means ---------- */
  function limitOf(kind){ return (ST&&ST.limits_on&&ST.limits&&ST.limits[kind])||null; }
  /* null = may post. A pause does not stop a GutCheck call (its reason waits) */
  function stopped(kind){ if(!ST) return null;
    if(ST.state==='banned'||ST.state==='review') return 'read_only';
    if(ST.state==='paused'&&kind!=='vote') return 'paused';
    var l=limitOf(kind); return l&&l.left<=0?'limit':spent(kind)?'checks':null; }
  function days(d){ return n(d,'day','days'); }
  /* how long the pause that just began is. null for one the admin set by hand */
  function pauseLong(){ var d=ST&&ST.state==='paused'&&ST.step>0?(ST.pause_days||[])[ST.step-1]:null; return d?days(d):null; }
  /* for the page's window after the check that used the last one of the day */
  function lastOne(kind){ var l=limitOf(kind); return l&&l.left<=0&&ST.state==='ok'?'That was the last of today\u2019s '+n(l.limit,KINDS[l.kind][0],KINDS[l.kind][1])+'. '+comes(l):''; }
  function moreToGo(){ var left=Math.max(ST.strikes_for_pause-ST.strikes,1);
    return left+' more within '+ST.strike_window_hours+' hours '+(ST.next_pause_days==null?(left===1?'makes':'make')+' this account read-only, for good':(left===1?'pauses':'pause')+' your posting for '+days(ST.next_pause_days))+'.'; }
  function ifAgain(){ return ST.next_pause_days==null?'If it happens again, the account can only read, for good.':'If it happens again, the next pause is '+days(ST.next_pause_days)+'.'; }
  function pauseText(){ return 'You can post again on '+when(ST.paused_until)+'. Until then you can still read, like, make GutCheck calls and close your own case. '+ifAgain(); }
  function because(){ return ST&&ST.because?' The reason: '+ST.because:''; }   /* v4: the admin's words for a pause set by hand (262) */
  /* v4 (275): so many checks of this kind ended today without a post that no more is checked until midnight. Not for a call: it always counts, only its reason waits */
  function spent(kind){ var l=limitOf(kind); return !!(l&&ST.moderator_on&&kind!=='vote'&&l.tries_left!=null&&l.tries_left<=0); }
  function spentText(l){ return 'Today '+n(l.tries_used,'check','checks')+' of your '+KINDS[l.kind][1]+' ended without a post, so we can\u2019t check another one today. You can check it again after '+back(l.resets_at)+'.'; }
  function comes(l){ return (l.limit===1?'It comes':'They come')+' back at '+back(l.resets_at)+'.'; }
  function used(l){ return 'You\u2019ve used today\u2019s '+n(l.limit,KINDS[l.kind][0],KINDS[l.kind][1]); }

  /* ---------- the line in each form ---------- */
  /* v3: no call left, or read-only. 'stop': only the dilemma and its options stay, and the line stands above them. 'late': a reason is
     already written, so the form stays, its button is grey */
  function cardStop(){ var v=document.getElementById('today-reason'), s=on&&ST&&v?stopped('vote'):null; return !s?'':s==='limit'&&String(v.value||'').trim()?'late':'stop'; }
  function places(){ var by=function(id){ return document.getElementById(id); }, up=function(id, sel){ var e=by(id); return e&&e.closest(sel); };
    var f=up('f-submit','.form-actions'), r=up('rf-submit','.cd-form-act'), v=by('today-reason'), d=up('sm-next','.sm-foot'), o=by('today-opts');
    return [ f&&['case',f,'beforebegin'], r&&['reply',r,'beforebegin'], v&&(o&&cardStop()==='stop'?['vote',o,'beforebegin']:['vote',v,'afterend']), d&&['dilemma',d,'beforebegin'] ].filter(Boolean); }
  var HOW='<button type="button" class="pjl-link" data-pjl="rules">How strikes work</button>';
  /* a strike is for a post that is such text from top to bottom (246). One such box in a real post is corrected, without a strike.
     A reason has one box only. The reply form itself invites "N/A" for a single ask */
  var RULE={ 'case':'A case full of text like \u201Cn/a\u201D or \u201Cok\u201D is refused and is a strike.', dilemma:'A dilemma full of text like \u201Cn/a\u201D or \u201Cok\u201D is refused and is a strike.',
    vote:'Text like \u201Cn/a\u201D or \u201Cok\u201D is refused and is a strike.', reply:'A whole reply like \u201Cn/a\u201D or \u201Cok\u201D is refused and is a strike. \u201CN/A\u201D to a single ask is fine.' };
  function lineHtml(kind){
    var l=limitOf(kind), stop=stopped(kind), p=[], top='', w=KINDS[kind];
    if(stop==='read_only') return '<b class="pjl-red">'+esc(ST.message)+'</b>'+(kind==='reply'||kind==='vote'?' You can still <a href="/account.html">download your data or delete your account</a>.':'');
    if(stop==='limit') return '<b class="pjl-red">'+esc(used(l))+'.</b> '+esc(comes(l))+offer(l);   /* v3: before the pause, for somebody who is paused and has no call left either. offer: never in a pause */
    if(stop==='checks') return '<b class="pjl-red">'+esc(spentText(l))+'</b> You can keep writing and save it as a draft.'+(l.plan!=='pro'&&l.tries_pro>l.tries_limit?' <button type="button" class="pjl-link" data-pjl="offer" data-kind="'+esc(l.kind)+'">Upgrade now and get '+l.tries_pro+' a day</button>':'');
    if(ST.state==='paused'){
      if(kind==='vote'&&l&&l.left>0&&shows(l)) top=count(l,w);
      p.push('<b class="pjl-red">Posting is paused until '+esc(when(ST.paused_until))+'.</b>'+esc(because()));
      if(kind==='vote') p.push('Your call still counts. Your reason stays hidden and is checked after the pause.');
      else p.push(kind==='dilemma'?'You can keep writing. \u201CPost it live\u201D keeps it under Your drafts.':'You can keep writing and save it as a draft.');
      p.push(HOW); return rows(top, p);
    }
    if(l&&shows(l)) top=count(l,w);
    if(ST.moderator_on){
      if(ST.strikes>0) p.push('<b class="pjl-red">You have '+ST.strikes+' of '+n(ST.strikes_for_pause,'strike','strikes')+' in the last '+ST.strike_window_hours+' hours.</b>');
      p.push(RULE[kind]); p.push(HOW);
    }
    return rows(top, p);
  }
  function rows(top, p){ return (top?'<span class="pjl-row">'+top+'</span>':'')+(p.length?'<span class="pjl-row">'+p.join(' ')+'</span>':''); }
  function shows(l){ return l.plan!=='pro'||l.left<=PRO_SHOWS_LAST; }   /* Pro: only when the limit comes near (244) */
  function count(l, w){ return '<b class="pjl-n">'+n(l.left,w[0],w[1])+' left today.</b> Resets at '+esc(back(l.resets_at))+'.'+offer(l); }
  /* the way to more, beside every count of the free plan (247). Never for a paused or read-only member */
  function offer(l){ return l.plan==='pro'||ST.state!=='ok'||!(l.pro_limit>l.limit)?'':' Don\u2019t want to wait? <button type="button" class="pjl-link" data-pjl="offer" data-kind="'+esc(l.kind)+'">Upgrade now and get '+l.pro_limit+' a day</button>'; }
  /* v2: the buttons that post. They look grey at a stop, but a tap still opens the window that says why. A read-only account
     cannot keep a draft either, so there the message stands in place of the reply form */
  function grey(){ var c=document.getElementById('call-submit'), k=c&&c.closest('.call-card'), end=document.getElementById('sm-outcome');
    if(k&&k.classList.contains('pjl-stop')!==(cardStop()==='stop')) k.classList.toggle('pjl-stop');
    [['case','f-submit'],['reply','rf-submit'],['dilemma','sm-next'],['vote','call-submit']].forEach(function(x){ var b=document.getElementById(x[1]); if(!b) return; var s=on&&ST&&(x[0]!=='dilemma'||end)?stopped(x[0]):null;   /* the dilemma form posts on its last step only */
    if(b.classList.contains('pjl-off')!==!!s){ b.classList.toggle('pjl-off',!!s); if(s) b.setAttribute('aria-disabled','true'); else b.removeAttribute('aria-disabled'); }
    var f=x[0]==='reply'&&b.closest('.cd-form'); if(f&&f.classList.contains('pjl-ro')!==(s==='read_only')) f.classList.toggle('pjl-ro',s==='read_only'); }); }
  function draw(){
    if(!on||!ST) return; css(); grey();
    places().forEach(function(p){
      var html=lineHtml(p[0]), e=p[2]==='afterend'?p[1].nextElementSibling:p[1].previousElementSibling;
      if(p[0]==='vote') [].slice.call(document.querySelectorAll('.pjl-line[data-kind="vote"]')).forEach(function(x){ if(x!==e) x.parentNode.removeChild(x); });   /* v3: it has two places */
      if(!e||!e.classList.contains('pjl-line')){ if(!html) return; e=document.createElement('div'); e.className='pjl-line'; e.setAttribute('data-kind',p[0]); p[1].insertAdjacentElement(p[2],e); }
      if(e._html!==html){ e._html=html; e.innerHTML=html; e.hidden=!html; }
    });
  }
  document.addEventListener('click', function(e){ var b=e.target&&e.target.closest&&e.target.closest('[data-pjl="rules"],[data-pjl="offer"]'); if(!b||!ST) return; e.preventDefault();
    var k=b.getAttribute('data-kind'); if(b.getAttribute('data-pjl')==='rules') rules(); else if(stopped(k)==='checks') tooMany(k, false); else upgrade(k, false); });

  /* ---------- the windows ---------- */
  var box=null, before=null;
  function shut(){ if(!box) return; var b=box; box=null; document.removeEventListener('keydown', keys, true); if(b.parentNode) b.parentNode.removeChild(b); if(before&&before.focus&&document.contains(before)) before.focus({ preventScroll:true }); before=null; }
  function keys(e){ if(!box) return;
    if(e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); shut(); return; }
    if(e.key!=='Tab') return; var f=[].slice.call(box.querySelectorAll('button:not([disabled]),a[href]')); if(!f.length) return;
    var i=f.indexOf(document.activeElement); if(e.shiftKey&&i<=0){ e.preventDefault(); f[f.length-1].focus(); } else if(!e.shiftKey&&(i<0||i===f.length-1)){ e.preventDefault(); f[0].focus(); } }
  function open(name, title, html, buttons){
    var was=box?before:document.activeElement; before=null; shut(); css(); before=was;
    box=document.createElement('div'); box.className='pjl-ov'; box.setAttribute('data-window',name);
    box.innerHTML='<div class="pjl-win" role="dialog" aria-modal="true" aria-labelledby="pjl-h" tabindex="-1"><div class="pjl-pill">'+(name==='upgrade'?'Pro':name==='limit'?'Today':'\u2728 AI moderator')+'</div><div class="pjl-h" id="pjl-h">'+esc(title)+'</div>'+html+'<div class="pjl-act">'+buttons+'</div></div>';
    document.body.appendChild(box); var b=box; b.onclick=function(e){ if(e.target===b||(e.target.closest&&e.target.closest('[data-pjl="shut"]'))) shut(); };
    document.addEventListener('keydown', keys, true); b.firstChild.focus({ preventScroll:true });
    return b;
  }
  function btn(label, main, what){ return '<button type="button" class="pjl-b'+(main?' main':'')+'" data-pjl="'+(what||'shut')+'">'+esc(label)+'</button>'; }
  function dots(k){ var h='', all=Math.min(ST.strikes_for_pause,8); for(var i=1;i<=all;i++) h+='<i'+(i<=k?' class="on"':'')+'></i>'; return '<div class="pjl-dots" aria-hidden="true">'+h+'</div>'; }
  function card(k, head, text, link, calm){ return '<div class="pjl-sk'+(calm?' calm':'')+'">'+dots(k)+'<div><div class="pjl-sk-h">'+esc(head)+'</div><div class="pjl-sk-t">'+esc(text)+'</div>'+(link?'<button type="button" class="pjl-link" data-pjl="rules">'+esc(link)+'</button>':'')+'</div></div>'; }
  /* for the page's own window after a refusal that was a strike. '' when there is nothing to say (the admin, a double tap) */
  function strikeBox(){ if(!ST||!ST.moderator_on) return '';
    if(ST.state==='paused') return card(ST.strikes_for_pause,'Strike '+ST.strikes_for_pause+' of '+ST.strikes_for_pause+' within '+ST.strike_window_hours+' hours',pauseText(),'How strikes work');
    if(!(ST.strikes>0)||ST.state!=='ok') return '';
    return card(ST.strikes,'Strike '+ST.strikes+' of '+ST.strikes_for_pause+', registered just now',moreToGo(),'What is a strike?'); }

  function rules(){
    if(!ST) return null;
    var N=ST.strikes_for_pause, H=ST.strike_window_hours, P=ST.pause_days||[], NTH=['First','Second','Third','Fourth','Fifth','Sixth','Seventh'], at=Math.min(ST.step||0,P.length);
    var mine=ST.state==='paused'?card(ST.because?ST.strikes:N,'Your posting is paused','You can post again on '+when(ST.paused_until)+'.'+because())
      :ST.state!=='ok'?'':ST.strikes>0?card(ST.strikes,'You have '+n(ST.strikes,'strike','strikes')+' in the last '+H+' hours',moreToGo().replace(' within '+H+' hours',''))
      :card(0,'You have no strikes in the last '+H+' hours',moreToGo().replace(/^\d+ more/,String(N)),'',true);
    var rows=P.map(function(d,i){ return [NTH[i]||(i+1)+'th','<b>'+d+'-day</b> pause']; }).concat([[NTH[P.length]||(P.length+1)+'th','<b>Read-only</b>, for good']]);
    var li=function(a){ return '<ul>'+a.map(function(x){ return '<li>'+x+'</li>'; }).join('')+'</ul>'; };
    return open('rules','How strikes work','<div class="pjl-r"><p>A strike is a mark on your account when a post clearly breaks the rules. It keeps adverts, abuse and empty text out, so people here find real decisions and honest advice.</p>'
      +'<p class="pjl-one">Text that says nothing is a strike only when it fills the whole post. If just some boxes hold it, the moderator shows you what to correct, without a strike. One post is one strike at most.</p>'+mine
      +'<h4>What happens</h4><table><tr><th>'+n(N,'strike','strikes')+' in '+H+' hours</th><th>What follows</th></tr>'
      +rows.map(function(r,i){ var y=i===at&&ST.state!=='banned'&&ST.state!=='review'&&(ST.strikes>0||at>0);   /* not for somebody who never had one */ return '<tr'+(y?' class="you"':'')+'><td>'+r[0]+' time'+(y?' <span class="pjl-tag">next for you</span>':'')+'</td><td>'+r[1]+'</td></tr>'; }).join('')+'</table>'
      +'<p class="pjl-after">In a pause you can still read, like, make GutCheck calls and close your own case. Every '+n(ST.step_back_months,'month','months')+' without a strike takes you one step back up this table.</p>'
      +'<div class="pjl-two"><div><h4>This is a strike</h4>'+li(['A whole post that says nothing: \u201Cn/a\u201D, \u201Cok\u201D, \u201Ctest\u201D, random letters','Adverts, or promoting your own course, newsletter or service, in any box','Insults, threats, or exposing somebody, in any box','The same refused text again'])+'</div>'
      +'<div><h4>This never is</h4>'+li(['A short, real opinion: \u201CCheaper to undo.\u201D','A post that needs a fix, or mild language','Company names or numbers left in by mistake','Your own contact details, or \u201CDM me\u201D, beside a real answer','Honest questions about hard subjects'])+'</div></div>'
      +'<h4>How to avoid one</h4>'+li(['Write one full sentence with your reason. That is enough.','Criticise the plan, never the person.','Leave out links to your own offers.','Refused? Change the text before you post again.'])
      +'<div class="pjl-foot"><p><b>Think we got it wrong?</b> Tap \u201CAsk a person to review\u201D. Under a GutCheck reason the link says \u201CAsk a person\u201D. If they approve your post, its strike is removed.</p><p>All rules: <a class="pjl-link" href="/community-guidelines.html" target="_blank" rel="noopener">Community guidelines</a> \u00B7 Who checks: <a class="pjl-link" href="/ai-policy.html" target="_blank" rel="noopener">How we use AI</a></p></div></div>', btn('Got it',true)); }
  function paused(saved){ return open('paused','Your posting is paused',(saved?'<p class="pjl-p">Your text is saved under Your drafts.</p>':'')+card(ST.because?ST.strikes:ST.strikes_for_pause,'You can post again on '+when(ST.paused_until),(because()+' Until then you can still read, like, make GutCheck calls and close your own case. '+(ST.because?'':ifAgain())).trim(),'How strikes work'),btn('Got it',true)); }
  function readOnly(){ return open('read_only','This account can only read','<p class="pjl-p">'+esc(String(ST.message||'').replace(/^This account can only read(\. | while )/,function(m,x){ return x==='. '?'':m; }))+'</p><p class="pjl-p">You can still <a href="/account.html">download your data or delete your account</a>.</p>',btn('Close',true)); }
  /* at a limit (232, 236, 239). The button is the one place where the payment page will be connected (M3) */
  function upgrade(kind, saved){
    var l=limitOf(kind); if(!l) return null;
    var some=l.left>0, title=some?'More every day with Pro':used(l);   /* some: the member tapped the offer in the line */
    var t='<p class="pjl-p">'+(some?'You have '+l.left+' of today\u2019s '+n(l.limit,KINDS[l.kind][0],KINDS[l.kind][1])+' left. '+(l.limit===1?'It resets':'They reset')+' at '+esc(back(l.resets_at))+'.':esc(comes(l)))+(saved?' '+(typeof saved==='string'?esc(saved):'Your text is saved.'):'')+'</p>';
    if(l.plan==='pro'||ST.state!=='ok') return open('limit',title,t,btn('Got it',true));   /* a paused member never sees the upgrade, not at the day's last call either */
    var NAMES=[['vote','GutCheck calls'],['reply','DecisionRoom replies'],['case','DecisionRoom cases'],['dilemma','GutCheck dilemmas']];
    var b=open('upgrade',title,t+'<div class="pjl-r"><table><tr><th>Every day</th><th>Free</th><th>Pro</th></tr>'+NAMES.map(function(x){ var y=ST.limits[x[0]]; return y?'<tr'+(x[0]===kind?' class="hit"':'')+'><td>'+x[1]+'</td><td>'+y.limit+'</td><td><b>'+y.pro_limit+'</b></td></tr>':''; }).join('')+'</table>'
      +'<h4>Also coming with Pro</h4><ul><li>AI help writing cases and dilemmas</li><li>Summaries of a room</li><li>Cases like yours</li><li>Practice packs</li><li>The Judgment Certificate</li><li>The Pro badge</li></ul></div>'
      +'<p class="pjl-soon" role="status" aria-live="polite"></p>', btn('Upgrade to Pro',true,'upgrade')+btn(some?'Not now':'Wait until '+back(l.resets_at),false));
    b.querySelector('[data-pjl="upgrade"]').onclick=function(){ b.querySelector('.pjl-soon').textContent='Pro is coming soon.'; };
    return b;
  }
  /* v4: too many checks today (275). The same offer as at a limit, never for Pro or a paused member */
  function tooMany(kind, saved){ var l=limitOf(kind); if(!l) return null; var more=l.plan!=='pro'&&ST.state==='ok'&&l.tries_pro>l.tries_limit;
    var b=open(more?'upgrade':'limit','No more checks today','<p class="pjl-p">'+esc(spentText(l))+(saved?' '+(typeof saved==='string'?esc(saved):'Your text is saved under Your drafts.'):'')+'</p>'+(more?'<p class="pjl-p">Pro gives you up to '+l.tries_pro+' of these a day.</p><p class="pjl-soon" role="status" aria-live="polite"></p>':''),
      more?btn('Upgrade to Pro',true,'upgrade')+btn('Wait until '+back(l.resets_at),false):btn('Got it',true));
    if(more) b.querySelector('[data-pjl="upgrade"]').onclick=function(){ b.querySelector('.pjl-soon').textContent='Pro is coming soon.'; };
    return b; }
  /* the page calls this when a member tries to post: it opens the window that fits, or returns false when nothing stops them */
  function tell(kind, o){ var s=stopped(kind); if(!s) return false;
    if(s==='read_only') readOnly(); else if(s==='paused') paused(!!(o&&o.saved)); else if(s==='checks') tooMany(kind, (o&&o.saved)||false); else upgrade(kind, (o&&o.saved)||false); return true; }

  /* ---------- the looks: the page's own colours, so every theme fits ---------- */
  function css(){ if(styled) return; styled=true;
    var head=/bebas/i.test(getComputedStyle(document.documentElement).getPropertyValue('--font-display'))?'var(--font-body)':'var(--font-display)', s=document.createElement('style'); s.id='pjl-standing-css';
    s.textContent='.pjl-line{font-size:.78rem;color:var(--muted);line-height:1.5;margin:.6rem 0;text-align:left;overflow-wrap:anywhere}.pjl-line[hidden]{display:none}.pjl-row{display:block}.pjl-row+.pjl-row{margin-top:.25rem}.pjl-red{color:var(--red)}.pjl-line .pjl-n{color:var(--white)}'
      +'.pjl-link{background:none;border:0;padding:0;margin:0;font:inherit;font-weight:700;color:var(--accent);text-decoration:underline;text-underline-offset:2px;cursor:pointer}.pjl-sk .pjl-link{margin-top:.35rem;font-size:.82rem}'
      +'.pjl-ov{position:fixed;inset:0;z-index:710;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;padding:1.2rem}'
      +'.pjl-win{background:var(--card);color:var(--white);border:1px solid var(--border2);border-radius:16px;max-width:480px;width:100%;max-height:90vh;overflow-y:auto;padding:1.5rem 1.5rem 1.3rem;box-shadow:0 24px 60px rgba(0,0,0,.5);text-align:left;font-family:var(--font-body);outline:none;box-sizing:border-box}'
      +'.pjl-pill{display:inline-flex;align-items:center;font-size:.6rem;font-weight:800;letter-spacing:.7px;text-transform:uppercase;color:var(--accent);background:rgba(var(--accent-rgb),.1);border:1px solid rgba(var(--accent-rgb),.28);border-radius:100px;padding:.18rem .6rem;margin-bottom:.75rem}'
      +'.pjl-h{font-family:'+head+';font-size:1.6rem;line-height:1.3;letter-spacing:.3px;color:var(--white);margin-bottom:.5rem}.pjl-win .pjl-p{font-size:.88rem;color:var(--muted);line-height:1.55;margin:0 0 .8rem}.pjl-p a{color:var(--accent);font-weight:700}'
      +'.pjl-sk{display:flex;gap:.8rem;align-items:flex-start;border:1px solid var(--border2);border-left:3px solid var(--red);background:var(--surface);border-radius:11px;padding:.75rem .85rem;margin:.8rem 0 .9rem}.pjl-sk.calm{border-left-color:var(--border2)}'
      +'.pjl-dots{display:flex;gap:.3rem;padding-top:.28rem;flex:none}.pjl-dots i{width:.72rem;height:.72rem;border-radius:50%;border:1.5px solid var(--red);box-sizing:border-box}.pjl-dots i.on{background:var(--red)}.calm .pjl-dots i{border-color:var(--muted2)}'
      +'.pjl-sk-h{font-size:.92rem;font-weight:700;color:var(--white);line-height:1.35}.pjl-sk-t{font-size:.82rem;color:var(--muted);line-height:1.5;margin-top:.12rem}'
      +'.pjl-r h4{font-family:var(--font-body);font-size:.86rem;font-weight:700;letter-spacing:0;text-transform:none;color:var(--white);margin:1rem 0 .3rem}.pjl-r p,.pjl-r li{font-size:.83rem;color:var(--muted);line-height:1.5}.pjl-r p{margin:0}.pjl-r .pjl-one,.pjl-r .pjl-after{margin-top:.5rem}.pjl-r ul{margin:0;padding-left:1.05rem;list-style:disc}.pjl-r li{margin:.12rem 0}.pjl-r b{color:var(--white)}'
      +'.pjl-r table{width:100%;border-collapse:collapse;margin:.35rem 0 0;font-size:.83rem}.pjl-r th{font-size:.6rem;font-weight:800;letter-spacing:.6px;text-transform:uppercase;color:var(--muted2);text-align:left;padding:.35rem .6rem;border-bottom:1px solid var(--border2)}.pjl-r td{padding:.5rem .6rem;border-bottom:1px solid var(--border2);color:var(--white);vertical-align:top}.pjl-r tr.you td{background:rgba(var(--red-rgb),.07)}.pjl-r tr.hit td{background:rgba(var(--accent-rgb),.09);font-weight:700}'
      +'.pjl-tag{display:inline-block;font-size:.62rem;font-weight:800;letter-spacing:.3px;color:var(--red);border:1px solid rgba(var(--red-rgb),.4);border-radius:100px;padding:.05rem .45rem;margin-left:.2rem;white-space:nowrap}'
      +'.pjl-two{display:grid;grid-template-columns:1fr 1fr;gap:.2rem 1.1rem}.pjl-foot{border-top:1px solid var(--border2);margin-top:.95rem;padding-top:.75rem}.pjl-win .pjl-soon{font-size:.88rem;font-weight:700;color:var(--accent);margin:.9rem 0 0}.pjl-soon:empty{display:none}'
      +'.pjl-act{display:flex;flex-wrap:wrap;gap:.55rem;margin-top:1.1rem}.pjl-b{font:inherit;font-size:.84rem;font-weight:600;padding:.6rem 1.05rem;border-radius:var(--radius,3px);border:1px solid var(--border2);background:transparent;color:var(--white);cursor:pointer}.pjl-b:hover{border-color:var(--accent)}.pjl-b.main{background:var(--accent);border-color:var(--accent);color:var(--btn-ink,#fff)}.pjl-b:focus-visible,.pjl-link:focus-visible{outline:2px solid var(--accent);outline-offset:2px}'
      +'.pjl-line a{color:var(--accent);font-weight:700}.pjl-off,.pjl-off:hover{background:var(--border2)!important;color:var(--muted)!important;box-shadow:none!important;transform:none!important}.cd-form.pjl-ro>*:not(.pjl-line){display:none!important}.cd-form.pjl-ro .pjl-line{margin:0}'
      +'.cd-form textarea.mod-flag,.cd-form select.mod-flag{border-color:rgba(var(--red-rgb),.6)}.cd-form .mod-fnote{margin:.45rem 0 .2rem}.mc-modal .pjl-link,.gcm-modal .pjl-link{font-size:.84rem}'
      +'.call-card.pjl-stop .call-howto,.call-card.pjl-stop .call-reason,.call-card.pjl-stop .call-predict,.call-card.pjl-stop .call-go{display:none}.call-card.pjl-stop .pjl-line{font-size:.86rem;margin:.2rem 0 .9rem}.call-btnrow:has(.pjl-off)+.call-missing{display:none}'
      +'.call-card.pjl-stop .call-opt,.call-card.pjl-stop .call-opt:hover{background:var(--surface);border-color:var(--border);color:var(--muted);transform:none}.call-card.pjl-stop .call-opt b,.call-card.pjl-stop .call-opt .opt-k{color:var(--muted)}'
      +'@media(max-width:520px){.pjl-two{grid-template-columns:1fr}.pjl-ov{padding:.8rem}.pjl-win{padding:1.25rem 1.1rem 1.1rem}.pjl-b{min-height:44px}.pjl-link{padding:.2rem 0}}';
    document.head.appendChild(s); }

  window.pjlStanding={ heard:heard, refresh:function(){ if(on) ask(); }, stopped:stopped, tell:tell, rules:rules, strikeBox:strikeBox, mark:mark, since:since, pauseLong:pauseLong, lastOne:lastOne, get:function(){ return ST; },
    until:function(){ return ST&&ST.paused_until?when(ST.paused_until):''; }, offer:function(kind){ var l=limitOf(kind); return l?offer(l):''; }, on:function(){ return on; }, changed:null };
})();
