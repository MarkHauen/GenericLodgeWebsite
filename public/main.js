var hamburger=document.getElementById('hamburger');
var mobileMenu=document.getElementById('mobileMenu');
hamburger.addEventListener('click',function(){
  var open=mobileMenu.classList.toggle('open');
  hamburger.setAttribute('aria-expanded',open);
  var spans=hamburger.querySelectorAll('span');
  if(open){spans[0].style.transform='translateY(7px) rotate(45deg)';spans[1].style.opacity='0';spans[2].style.transform='translateY(-7px) rotate(-45deg)';}
  else{spans[0].style.transform=spans[2].style.transform='';spans[1].style.opacity='';}
});
document.querySelectorAll('.mnav').forEach(function(a){a.addEventListener('click',function(){
  mobileMenu.classList.remove('open');
  hamburger.setAttribute('aria-expanded','false');
  hamburger.querySelectorAll('span').forEach(function(s){s.style.transform='';s.style.opacity='';});
});});
// Only published Firestore events supply a next meeting date.
document.getElementById('nextDate').textContent='See Schedule';
document.getElementById('nextWeekday').textContent='Contact us for details';
var observer=new IntersectionObserver(function(entries){entries.forEach(function(e){if(e.isIntersecting)e.target.classList.add('visible');});},{threshold:0.1,rootMargin:'0px 0px -40px 0px'});
document.querySelectorAll('.reveal').forEach(function(el){observer.observe(el);});
var heroBg=document.getElementById('heroBg');
window.addEventListener('scroll',function(){if(window.scrollY<window.innerHeight)heroBg.style.transform='scale(1.06) translateY('+(window.scrollY*0.28)+'px)';},{passive:true});
var navbar=document.getElementById('navbar');
window.addEventListener('scroll',function(){navbar.style.background=window.scrollY>60?'rgba(15,23,41,0.99)':'rgba(15,23,41,0.95)';},{passive:true});

// ── Configurable About section ─────────────────────────────────────────────
(function(){
  if(typeof firebase==='undefined'||!firebase.firestore)return;
  var db=firebase.firestore();

  db.doc('siteContent/about').get().then(function(snap){
    if(!snap.exists)return;
    var d=snap.data()||{};

    setText('aboutTag',d.tag);
    setText('aboutTitle',d.title);
    setText('aboutP1',d.p1);
    setText('aboutP2',d.p2);
    setText('aboutP3',d.p3);
    if(typeof d.imageUrl==='string'&&d.imageUrl.trim()){
      var imgEl=document.getElementById('aboutImg');
      if(imgEl)imgEl.src=d.imageUrl.trim();
    }

    var facts=Array.isArray(d.facts)?d.facts:[];
    for(var i=0;i<4;i++){
      if(facts[i]){
        setText('aboutFactVal'+(i+1),facts[i].value);
        setText('aboutFactLbl'+(i+1),facts[i].label);
      }
    }
  }).catch(function(){/* keep static fallback */});

  function setText(id,val){
    if(typeof val!=='string')return;
    var el=document.getElementById(id);
    if(!el)return;
    var text=val.trim();
    if(!text)return;
    el.textContent=text;
  }
})();

// ── Dynamic announcements ────────────────────────────────────────────────────
(function(){
  if(typeof firebase==='undefined')return;
  var db=firebase.firestore();
  var section=document.getElementById('noticesSection');
  var list=document.getElementById('noticesList');

  // Fetch all and filter/sort client-side to avoid composite index requirements
  db.collection('announcements').get()
    .then(function(snap){
      if(snap.empty)return;
      var items=[];
      snap.forEach(function(doc){
        var d=doc.data();
        if(d.active)items.push(d);
      });
      if(!items.length)return;
      // Sort: pinned first, then by createdAt desc
      items.sort(function(a,b){
        if(b.pinned&&!a.pinned)return 1;
        if(a.pinned&&!b.pinned)return -1;
        var at=a.createdAt?a.createdAt.seconds:0;
        var bt=b.createdAt?b.createdAt.seconds:0;
        return bt-at;
      });
      items.forEach(function(d){
        var card=document.createElement('div');
        card.className='notice-card'+(d.pinned?' pinned':'');
        var cat=d.category||'notice';
        var pin=d.pinned?'<span class="notice-pinned">&#9733; Pinned</span>':'';
        card.innerHTML=
          '<div class="notice-card-header">'+
            '<span class="notice-badge notice-badge-'+esc(cat)+'">'+esc(cat)+'</span>'+pin+
          '</div>'+
          '<h4>'+esc(d.title)+'</h4>'+
          '<p>'+esc(d.body)+'</p>';
        list.appendChild(card);
      });
      section.style.display='block';
    })
    .catch(function(){/* silently skip if Firestore not available */});

  function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
})();

// ── Events: next-meeting card + calendar modal ───────────────────────────────
(function(){
  var eventsCache=[];      // [{id,title,type,time,timeNote,location,description,date}] asc by date
  var calEvByDay={};       // 'YYYY-MM-DD': [event,...]
  var calYear,calMonth;
  var MONTHS=['January','February','March','April','May','June','July','August','September','October','November','December'];
  var DAY_ABBR=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

  function pad(n){return n<10?'0'+n:''+n;}
  function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
  function dateKey(d){return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());}

  // Load upcoming events from Firestore
  if(typeof firebase!=='undefined'&&firebase.firestore){
    var db=firebase.firestore();
    var now=new Date();now.setHours(0,0,0,0);
    db.collection('events')
      .where('date','>=',firebase.firestore.Timestamp.fromDate(now))
      .orderBy('date','asc')
      .limit(100)
      .get()
      .then(function(snap){
        snap.forEach(function(doc){
          var d=doc.data();
          if(!d.active)return;
          var dateObj=d.date.toDate();
          var ev={id:doc.id,title:d.title||'',type:d.type||'meeting',
            time:d.time||'',timeNote:d.timeNote||'',
            location:d.location||'',description:d.description||'',date:dateObj};
          eventsCache.push(ev);
          var k=dateKey(dateObj);
          if(!calEvByDay[k])calEvByDay[k]=[];
          calEvByDay[k].push(ev);
        });
        // Update next-meeting card with real data
        if(eventsCache.length>0){
          var next=eventsCache[0];
          var d=next.date;
          document.getElementById('nextDate').textContent=d.toLocaleDateString('en-US',{month:'long',day:'numeric'});
          document.getElementById('nextWeekday').textContent=d.toLocaleDateString('en-US',{weekday:'long',year:'numeric'});
          var timeEl=document.getElementById('nextEventTime');
          if(timeEl)timeEl.textContent=next.time+(next.timeNote?' \u00B7 '+next.timeNote:'');
          var locEl=document.getElementById('nextEventLocation');
          if(locEl&&next.location)locEl.textContent=next.location;
          var titleEl=document.getElementById('nextEventTitle');
          if(titleEl)titleEl.textContent=next.title;
          var descEl=document.getElementById('nextEventDesc');
          if(descEl){
            if(next.description){descEl.textContent=next.description;descEl.style.display='block';}
            else{descEl.style.display='none';}
          }
          var noteEl=document.getElementById('nextEventNote');
          if(noteEl)noteEl.style.display='none';
        }
      })
      .catch(function(){/* silently skip */});
  }

  // Wire up the "View All Upcoming Events" button
  var openBtn=document.getElementById('openCalBtn');
  if(openBtn)openBtn.addEventListener('click',openCalModal);

  // Calendar modal controls
  var calModal=document.getElementById('calModal');
  if(!calModal)return;
  document.getElementById('calClose').addEventListener('click',closeCalModal);
  document.getElementById('calOverlay').addEventListener('click',closeCalModal);
  document.getElementById('calPrev').addEventListener('click',function(){
    calMonth--;if(calMonth<0){calMonth=11;calYear--;}
    document.getElementById('calEventPanel').style.display='none';
    renderCal();
  });
  document.getElementById('calNext').addEventListener('click',function(){
    calMonth++;if(calMonth>11){calMonth=0;calYear++;}
    document.getElementById('calEventPanel').style.display='none';
    renderCal();
  });
  document.addEventListener('keydown',function(e){
    if(e.key==='Escape'&&calModal.style.display==='flex')closeCalModal();
  });

  function openCalModal(){
    var n=new Date();calYear=n.getFullYear();calMonth=n.getMonth();
    calModal.style.display='flex';
    document.body.style.overflow='hidden';
    document.getElementById('calEventPanel').style.display='none';
    renderCal();
    if(window.lodgeLogEvent){
      window.lodgeLogEvent('open_events_calendar', { page: 'home' });
    }
  }
  function closeCalModal(){
    calModal.style.display='none';
    document.body.style.overflow='';
  }

  function renderCal(){
    var grid=document.getElementById('calGrid');
    grid.innerHTML='';
    document.getElementById('calMonthLabel').textContent=MONTHS[calMonth]+' '+calYear;
    // Day headers
    DAY_ABBR.forEach(function(d){
      var hdr=document.createElement('div');
      hdr.className='cal-hdr';hdr.textContent=d;
      grid.appendChild(hdr);
    });
    var firstDow=new Date(calYear,calMonth,1).getDay();
    var daysInMo=new Date(calYear,calMonth+1,0).getDate();
    var today=new Date();
    // Leading blanks
    for(var b=0;b<firstDow;b++){
      var blank=document.createElement('div');
      blank.className='cal-cell cal-blank';
      grid.appendChild(blank);
    }
    // Day cells
    for(var d=1;d<=daysInMo;d++){
      var cell=document.createElement('div');
      var key=calYear+'-'+pad(calMonth+1)+'-'+pad(d);
      var isToday=(d===today.getDate()&&calMonth===today.getMonth()&&calYear===today.getFullYear());
      var hasEvent=!!(calEvByDay[key]&&calEvByDay[key].length);
      cell.className='cal-cell'+(isToday?' cal-today':'')+(hasEvent?' cal-has-event':'');
      var numEl=document.createElement('span');
      numEl.textContent=d;cell.appendChild(numEl);
      if(hasEvent){
        var dot=document.createElement('div');dot.className='cal-dot';cell.appendChild(dot);
        (function(k){cell.addEventListener('click',function(){showDayEvents(k);});})(key);
      }
      grid.appendChild(cell);
    }
  }

  function showDayEvents(key){
    var evts=calEvByDay[key]||[];
    var panel=document.getElementById('calEventPanel');
    var listEl=document.getElementById('calEventList');
    listEl.innerHTML='';
    evts.forEach(function(ev){
      var item=document.createElement('div');item.className='cal-event-item';
      var d=ev.date;
      var dateStr=d.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'});
      var timeStr=ev.time;if(ev.timeNote)timeStr+=(' \u00B7 '+ev.timeNote);
      item.innerHTML=
        '<div class="cal-ev-date">'+esc(dateStr)+'</div>'+
        '<div class="cal-ev-title">'+esc(ev.title)+'</div>'+
        (timeStr?'<div class="cal-ev-detail">'+esc(timeStr)+'</div>':'')+
        (ev.location?'<div class="cal-ev-detail">'+esc(ev.location)+'</div>':'')+
        (ev.description?'<div class="cal-ev-desc">'+esc(ev.description)+'</div>':'');
      listEl.appendChild(item);
    });
    panel.style.display='block';
    panel.scrollIntoView({behavior:'smooth',block:'nearest'});
  }
})();

// ── Lodge News ───────────────────────────────────────────────────────────────
(function(){
  if(typeof firebase==='undefined')return;
  var db=firebase.firestore();
  var grid=document.getElementById('newsGrid');
  if(!grid)return;

  var modal=document.getElementById('newsModal');
  var modalOverlay=document.getElementById('newsModalOverlay');
  var modalClose=document.getElementById('newsModalClose');
  var modalTag=document.getElementById('newsModalTag');
  var modalTitle=document.getElementById('newsModalTitle');
  var modalDate=document.getElementById('newsModalDate');
  var modalBody=document.getElementById('newsModalBody');
  var modalFeaturedWrap=document.getElementById('newsModalFeaturedWrap');
  var modalFeatured=document.getElementById('newsModalFeatured');
  var modalGallery=document.getElementById('newsModalGallery');

  function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
  function normalizeImages(d){
    var images=[];
    if(Array.isArray(d.images)&&d.images.length){
      d.images.forEach(function(img){
        if(img&&img.url){
          images.push({url:String(img.url),alt:String(img.alt||''),featured:!!img.featured});
        }
      });
    } else if(d.imageUrl){
      images.push({url:String(d.imageUrl),alt:String(d.imageAlt||''),featured:true});
    }
    if(images.length&&!images.some(function(i){return i.featured;})){
      var fi=(typeof d.featuredImageIndex==='number'&&d.featuredImageIndex>=0&&d.featuredImageIndex<images.length)?d.featuredImageIndex:0;
      images[fi].featured=true;
    }
    return images;
  }
  function featuredImage(images){
    for(var i=0;i<images.length;i++)if(images[i].featured)return images[i];
    return images[0]||null;
  }

  function closeNewsModal(){
    if(!modal)return;
    modal.style.display='none';
    document.body.style.overflow='';
  }

  function openNewsModal(item){
    if(!modal)return;
    modalTitle.textContent=item.title||'';
    if(item.tag){modalTag.textContent=item.tag;modalTag.style.display='inline-block';}
    else{modalTag.textContent='';modalTag.style.display='none';}
    modalDate.textContent=item.dateStr||'';

    var paras=item.body?item.body.split(/\n\n+/):[];
    if(!paras.length&&item.body)paras=[item.body];
    if(!paras.length)paras=['No additional details were provided for this article.'];
    modalBody.innerHTML=paras.map(function(p){return '<p>'+esc(String(p).trim())+'</p>';}).join('');

    if(item.images.length){
      var feat=featuredImage(item.images);
      modalFeatured.src=feat.url;
      modalFeatured.alt=feat.alt||item.title||'News image';
      modalFeaturedWrap.style.display='block';
    } else {
      modalFeatured.removeAttribute('src');
      modalFeaturedWrap.style.display='none';
    }

    modalGallery.innerHTML='';
    if(item.images.length>1){
      item.images.forEach(function(img,idx){
        var btn=document.createElement('button');
        btn.type='button';
        btn.className='news-modal-thumb'+(img.featured?' active':'');
        btn.innerHTML='<img src="'+esc(img.url)+'" alt="'+esc(img.alt||('News image '+(idx+1)))+'" loading="lazy">';
        btn.addEventListener('click',function(){
          modalFeatured.src=img.url;
          modalFeatured.alt=img.alt||item.title||'News image';
          var thumbs=modalGallery.querySelectorAll('.news-modal-thumb');
          for(var t=0;t<thumbs.length;t++)thumbs[t].classList.remove('active');
          btn.classList.add('active');
        });
        modalGallery.appendChild(btn);
      });
      modalGallery.style.display='grid';
    } else {
      modalGallery.style.display='none';
    }

    modal.style.display='flex';
    document.body.style.overflow='hidden';
  }

  if(modal&&modalOverlay&&modalClose){
    modalOverlay.addEventListener('click',closeNewsModal);
    modalClose.addEventListener('click',closeNewsModal);
    document.addEventListener('keydown',function(e){
      if(e.key==='Escape'&&modal.style.display==='flex')closeNewsModal();
    });
  }

  db.collection('news').get()
    .then(function(snap){
      var items=[];
      snap.forEach(function(doc){
        var d=doc.data();
        if(!d.active)return;
        var images=normalizeImages(d);
        items.push({
          title:d.title||'',
          tag:d.tag||'',
          body:d.body||'',
          date:d.date||null,
          images:images
        });
      });
      if(!items.length)return; // Keep static fallback cards

      // Sort newest first
      items.sort(function(a,b){
        var at=a.date?a.date.seconds:0;
        var bt=b.date?b.date.seconds:0;
        return bt-at;
      });

      grid.innerHTML='';
      items.forEach(function(d){
        var dateStr='';
        if(d.date){dateStr=d.date.toDate().toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'});}
        d.dateStr=dateStr;

        var feat=featuredImage(d.images);
        var imgHtml='';
        if(feat){imgHtml='<div class="news-img"><img src="'+esc(feat.url)+'" alt="'+esc(feat.alt||d.title)+'" loading="lazy"></div>';}

        var card=document.createElement('div');
        card.className='news-card reveal news-expandable';
        card.setAttribute('role','button');
        card.setAttribute('tabindex','0');
        card.setAttribute('aria-label','Open article: '+(d.title||'News article'));
        card.innerHTML=imgHtml+
          '<div class="news-body">'+
            (d.tag?'<span class="news-tag">'+esc(d.tag)+'</span>':'')+
            '<h3>'+esc(d.title)+'</h3>'+
            (dateStr?'<p class="news-date">'+dateStr+'</p>':'')+
            '<div class="news-expand-hint">Read article <span aria-hidden="true">&rarr;</span></div>'+
          '</div>';
        grid.appendChild(card);

        card.addEventListener('click',function(){openNewsModal(d);});
        card.addEventListener('keydown',function(e){
          if(e.key==='Enter'||e.key===' '){e.preventDefault();openNewsModal(d);} 
        });

        // Re-enroll card in reveal observer
        if(typeof observer!=='undefined')observer.observe(card);
      });
    })
    .catch(function(){/* keep static cards */});
})();

// ── Gallery Photos ─────────────────────────────────────────────────────────────────
(function(){
  if(typeof firebase==='undefined')return;
  var db=firebase.firestore();
  var grid=document.getElementById('galleryGrid');
  if(!grid)return;

  function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}

  db.collection('photos').get()
    .then(function(snap){
      var items=[];
      snap.forEach(function(doc){
        var d=doc.data();
        if(d.active)items.push(d);
      });
      if(!items.length)return; // keep static fallback

      items.sort(function(a,b){return(a.order||99)-(b.order||99);});

      grid.innerHTML='';
      items.forEach(function(d,i){
        var el=document.createElement('div');
        el.className='g-item'+(i===0?' g0':'');
        el.innerHTML=
          '<img src="'+esc(d.url)+'" alt="'+esc(d.alt||d.label||'')+'" loading="lazy">'+
          '<div class="g-overlay"><span class="g-label">'+esc(d.label||'')+'</span></div>';
        grid.appendChild(el);
      });
    })
    .catch(function(){/* keep static */});
})();

// ── Community Involvement ───────────────────────────────────────────────────────────
(function(){
  if(typeof firebase==='undefined')return;
  var db=firebase.firestore();
  var grid=document.getElementById('commGrid');
  if(!grid)return;

  function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}

  db.collection('community').get()
    .then(function(snap){
      var items=[];
      snap.forEach(function(doc){
        var d=doc.data();
        if(d.active)items.push(d);
      });
      if(!items.length)return;

      items.sort(function(a,b){return(a.order||99)-(b.order||99);});

      grid.innerHTML='';
      items.forEach(function(d){
        var tag=d.linkUrl?'a':'div';
        var el=document.createElement(tag);
        el.className='comm-card reveal';
        if(d.linkUrl){el.href=d.linkUrl;el.target='_blank';el.rel='noopener';}
        el.innerHTML=
          (d.imageUrl?'<div class="comm-img"><img src="'+esc(d.imageUrl)+'" alt="'+esc(d.imageAlt||d.title||'')+'" loading="lazy"></div>':'')+
          '<div class="comm-body"><h3>'+esc(d.title)+'</h3><p>'+esc(d.description||'')+'</p></div>';
        grid.appendChild(el);
        if(typeof observer!=='undefined')observer.observe(el);
      });
    })
    .catch(function(){/* keep static */});
})();

// ── Public Member Profiles ──────────────────────────────────────────────────
(function(){
  if(typeof firebase==='undefined')return;
  var db=firebase.firestore();
  var grid=document.getElementById('memberPubGrid');
  var section=document.getElementById('our-members');
  if(!grid||!section)return;

  function esc(s){return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
  function initials(name){
    var parts=String(name||'').trim().split(/\s+/);
    if(parts.length>=2)return(parts[0][0]+parts[parts.length-1][0]).toUpperCase();
    return String(name||'?')[0].toUpperCase();
  }
  function formatBday(mmdd){
    if(!mmdd)return'';
    var p=String(mmdd).split('-');
    if(p.length<2)return mmdd;
    var months=['January','February','March','April','May','June','July','August','September','October','November','December'];
    var m=parseInt(p[0],10)-1,day=parseInt(p[1],10);
    return(months[m]||p[0])+' '+day;
  }

  function openPubModal(d){
    var backdrop=document.getElementById('pubMemberModal');
    var avatarEl=document.getElementById('pubModalAvatar');
    avatarEl.innerHTML='';
    if(d.photoUrl){
      var img=document.createElement('img');
      img.src=d.photoUrl;img.alt=d.displayName||'';
      avatarEl.appendChild(img);
    }else{avatarEl.textContent=initials(d.displayName);}
    document.getElementById('pubModalName').textContent=d.displayName||'Member';
    var topBadges=document.getElementById('pubModalTopBadges');
    topBadges.innerHTML='';
    if(d.degree){
      var degBadge=document.createElement('span');
      degBadge.className='degree-badge';degBadge.textContent=d.degree;
      topBadges.appendChild(degBadge);
    }
    if(d.yearRaised){
      var yr=document.createElement('span');
      yr.style.cssText='font-size:.8rem;color:var(--text-light);align-self:center';
      yr.textContent='Raised '+d.yearRaised;
      topBadges.appendChild(yr);
    }
    var body=document.getElementById('pubModalBody');
    body.innerHTML='';
    if(d.currentOffice){
      var sec=document.createElement('div');sec.className='member-modal-section';
      var h4=document.createElement('h4');h4.textContent='Current Office';sec.appendChild(h4);
      var ob=document.createElement('span');ob.className='office-badge';ob.textContent=d.currentOffice;sec.appendChild(ob);
      body.appendChild(sec);
    }
    var bodArr=Array.isArray(d.appendantBodies)?d.appendantBodies:[];
    if(bodArr.length){
      var sec2=document.createElement('div');sec2.className='member-modal-section';
      var h4b=document.createElement('h4');h4b.textContent='Appendant Bodies';sec2.appendChild(h4b);
      var row=document.createElement('div');row.className='badge-row';
      bodArr.forEach(function(b){var s=document.createElement('span');s.className='body-badge';s.textContent=b;row.appendChild(s);});
      sec2.appendChild(row);body.appendChild(sec2);
    }
    if(d.bio){
      var sec3=document.createElement('div');sec3.className='member-modal-section';
      var h4c=document.createElement('h4');h4c.textContent='About';sec3.appendChild(h4c);
      var p=document.createElement('p');p.textContent=d.bio;sec3.appendChild(p);
      body.appendChild(sec3);
    }
    if(d.birthday){
      var sec4=document.createElement('div');sec4.className='member-modal-section';
      var h4d=document.createElement('h4');h4d.textContent='Birthday';sec4.appendChild(h4d);
      var p2=document.createElement('p');p2.textContent=formatBday(d.birthday);sec4.appendChild(p2);
      body.appendChild(sec4);
    }
    backdrop.style.display='flex';
    document.body.style.overflow='hidden';
  }

  function closePubModal(){
    var backdrop=document.getElementById('pubMemberModal');
    if(backdrop)backdrop.style.display='none';
    document.body.style.overflow='';
  }
  window.closePubModal=closePubModal;

  document.addEventListener('keydown',function(e){
    if(e.key==='Escape')closePubModal();
  });

  db.collection('members').where('isPublic','==',true).get()
    .then(function(snap){
      if(snap.empty)return;
      var members=[];
      snap.forEach(function(doc){members.push(doc.data());});
      members.sort(function(a,b){return(a.displayName||'').localeCompare(b.displayName||'');});
      section.style.display='';
      members.forEach(function(d){
        var card=document.createElement('div');
        card.className='member-pub-card reveal';
        var avatarHtml;
        if(d.photoUrl){
          avatarHtml='<div class="mem-pub-avatar"><img src="'+esc(d.photoUrl)+'" alt="'+esc(d.displayName||'')+'" loading="lazy"></div>';
        }else{
          avatarHtml='<div class="mem-pub-avatar mem-pub-initials">'+esc(initials(d.displayName))+'</div>';
        }
        var info='<p class="mem-pub-name">'+esc(d.displayName||'Member')+'</p>';
        if(d.degree)info+='<span class="mem-pub-degree">'+esc(d.degree)+'</span>';
        if(d.currentOffice)info+='<span class="mem-pub-office">'+esc(d.currentOffice)+'</span>';
        card.innerHTML=avatarHtml+'<div class="mem-pub-info">'+info+'</div>';
        (function(data){card.addEventListener('click',function(){openPubModal(data);});})(d);
        grid.appendChild(card);
        if(typeof observer!=='undefined')observer.observe(card);
      });
    })
    .catch(function(){});
})();