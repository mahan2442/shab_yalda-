(() => {
  const $ = (s) => document.querySelector(s);
  const fa = n => new Intl.NumberFormat("fa-IR").format(n);
  const cfg = window.YALDA_CONFIG || {};
  const configured = cfg.supabaseUrl?.startsWith("https://") && cfg.supabasePublishableKey && !cfg.supabasePublishableKey.includes("PASTE_");
  const db = configured && window.supabase ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabasePublishableKey) : null;
  let user = null, profile = null, authMode = "login", gameTimer = null, gameSpawn = null, score = 0, seconds = 30, pendingInvite = new URLSearchParams(location.search).get("invite");

  function toast(msg) { const el=$("#toast"); el.textContent=msg; el.classList.remove("hidden"); setTimeout(()=>el.classList.add("hidden"),3200); }
  function show(id) { $("#"+id).classList.remove("hidden"); }
  function hide(id) { $("#"+id).classList.add("hidden"); }
  function errText(e) { return e?.message || "خطایی رخ داد. دوباره تلاش کن."; }
  function configWarning() { if (!db) toast("ابتدا آدرس پروژه و Publishable Key را در config.js وارد کن."); }
  function setAuthUI() {
    $("#authOpen").classList.toggle("hidden",!!user); $("#logoutBtn").classList.toggle("hidden",!user);
    $("#userBadge").classList.toggle("hidden",!user); $("#userBadge").textContent=profile?.display_name || user?.phone || "";
    $("#letterOpen").disabled=!user; $("#copyInvite").disabled=!user; $("#gameOpen").disabled=!user; $("#gameOpen2").disabled=!user; $("#fortuneBtn").disabled=!user;
    $("#missions").classList.toggle("hidden",!user);
    $("#games").classList.toggle("hidden",!user);
    $("#missionAccess").classList.toggle("hidden",!!user);
    document.querySelectorAll("[data-private-nav]").forEach(a=>a.classList.toggle("hidden",!user));
    $("#letterStatus").textContent=user?"آماده‌ی نوشتن هستی":"برای شروع وارد حساب شو";
    $("#gameStatus").textContent=user?"برای سرگرمی آماده‌ای":"برای شروع وارد حساب شو";
  }
  async function loadProfile() {
    if (!user) { profile=null; setAuthUI(); return; }
    const {data,error}=await db.from("profiles").select("*").eq("id",user.id).maybeSingle();
    if(error) console.warn(error); profile=data; setAuthUI();
  }
  async function refreshPublic() {
    if(!db) return;
    const [p,w]=await Promise.all([
      db.from("prizes").select("id,title,description,image_url,created_at").eq("is_published",true).order("created_at",{ascending:false}),
      db.from("winners").select("id,display_name,prize_title,note,created_at").eq("is_published",true).order("created_at",{ascending:false})
    ]);
    if(!p.error) renderPrizes(p.data||[]);
    if(!w.error) renderWinners(w.data||[]);
  }
  function renderPrizes(rows) {
    $("#prizeGrid").innerHTML=rows.length?rows.map(x=>`<article class="card prize-card">${x.image_url?`<img src="${escapeHtml(x.image_url)}" alt="">`:`<div class="prize-placeholder">🎁</div>`}<div><h3>${escapeHtml(x.title)}</h3><p>${escapeHtml(x.description||"یادگاری جشنواره‌ی یلدا")}</p></div></article>`).join(""):'<div class="empty-state">هنوز جایزه‌ای منتشر نشده است.</div>';
  }
  function renderWinners(rows) {
    $("#winnerList").innerHTML=rows.length?rows.map(x=>`<article class="winner"><span class="winner-medal">✦</span><div><b>${escapeHtml(x.display_name)}</b><small>${escapeHtml(x.prize_title)}${x.note?" · "+escapeHtml(x.note):""}</small></div><span class="winner-date">${new Date(x.created_at).toLocaleDateString("fa-IR")}</span></article>`).join(""):'<div class="empty-state">هنوز نتیجه‌ای منتشر نشده است.</div>';
  }
  function escapeHtml(s) { return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
  async function refreshMission() {
    if(!db||!user) return;
    const {data,error}=await db.from("mission_completions").select("mission_code").eq("user_id",user.id);
    if(error) return;
    const done=new Set((data||[]).map(x=>x.mission_code));
    if(done.has("yalda_letter")) $("#letterStatus").textContent="✓ مأموریت تکمیل شده است";
  }
  async function submitLetter(e) {
    e.preventDefault(); if(!user||!db) return configWarning();
    const text=$("#letterInput").value.trim();
    const lines=text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    if(lines.length<5) { $("#letterMessage").textContent="لطفاً دست‌کم پنج خط جداگانه بنویس."; return; }
    const btn=e.submitter; btn.disabled=true;
    const {error}=await db.from("mission_completions").upsert({user_id:user.id,mission_code:"yalda_letter"},{onConflict:"user_id,mission_code"});
    btn.disabled=false;
    if(error) { $("#letterMessage").textContent=errText(error); return; }
    $("#letterInput").value=""; $("#lineCount").textContent="۰ از ۵ خط";
    $("#letterMessage").textContent="دل‌نوشته‌ات با موفقیت ثبت شد. ممنون از همراهی‌ات!";
    $("#letterStatus").textContent="✓ مأموریت تکمیل شده است"; toast("مأموریت دل‌نوشته تکمیل شد!");
  }
  async function refreshInvite() {
    if(!db || !user) return;
    const {data,error}=await db.rpc("get_my_invite_count");
    if(error) { console.warn(error); return; }
    const count=Math.min(Number(data||0),3);
    $("#inviteCount").textContent=`${fa(count)} از ۳ نفر ثبت شده‌اند`;
    $("#inviteProgressBar").style.width=(count/3*100)+"%";
    $("#inviteStatus").textContent=count>=3?"✓ مأموریت دعوت تکمیل شد":"لینک اختصاصی‌ات را برای دوستانت بفرست.";
    $("#copyInvite").textContent="کپی لینک اختصاصی من";
  }
  function getVisitorKey() {
    let key=localStorage.getItem("yalda_visitor_key");
    if(!key){ key=crypto.randomUUID(); localStorage.setItem("yalda_visitor_key",key); }
    return key;
  }
  async function openGiftFromLink() {
    if(!pendingInvite) return;
    show("giftModal");
    $("#openGift").textContent="باز کردن پاکت هدیه";
    $("#giftMessage").textContent="یک تبریک یلدایی برای تو فرستاده‌اند. پاکت را باز کن! 🍉";
  }
  async function claimInvite() {
    const btn=$("#openGift");
    if(!pendingInvite) return;
    const ownId=localStorage.getItem("yalda_own_invite_id");
    if((user && user.id===pendingInvite) || ownId===pendingInvite) {
      $("#giftEnvelope").classList.add("opened");
      $("#giftMessage").textContent="شیطون تقلب نکن! خودت نمی‌تونی لینک خودتو باز کنی 😜";
      btn.textContent="این پاکت برای خودت نیست";
      btn.disabled=true;
      return;
    }
    btn.disabled=true;
    $("#giftEnvelope").classList.add("opened");
    const {data,error}=await db.rpc("claim_yalda_invite",{p_inviter_id:pendingInvite,p_visitor_key:getVisitorKey()});
    if(error) {
      $("#giftMessage").textContent="پاکت باز شد؛ اما ثبت بازدید انجام نشد. دوباره بعداً امتحان کن.";
      btn.disabled=false; return;
    }
    const messages={duplicate:"تو قبلاً این پاکت را باز کرده‌ای؛ یک نفر فقط یک‌بار شمرده می‌شود. 🍉",full:"ظرفیت سه بازدیدکننده‌ی این لینک تکمیل شده است.",ok:"امیدواریم این تبریک، لبخند به لبت بیاورد! ❤️",self:"شیطون تقلب نکن! خودت نمی‌تونی لینک خودتو باز کنی 😜",invalid:"این لینک معتبر نیست."};
    $("#giftMessage").textContent=messages[data]||"پاکت یلدایی باز شد!";
    btn.textContent="پاکت باز شد 🎉";
    if(user) refreshInvite();
  }
  async function copyInviteLink() {
    if(!user) return;
    const url=new URL(location.href); url.search=""; url.searchParams.set("invite",user.id);
    try { await navigator.clipboard.writeText(url.toString()); toast("لینک اختصاصی کپی شد؛ برای سه نفر بفرست!"); }
    catch { prompt("لینک اختصاصی تو:",url.toString()); }
    refreshInvite();
  }
  function openGame() { if(!user) return; show("gameModal"); }
  function finishGame() {
    clearInterval(gameTimer); clearInterval(gameSpawn); gameTimer=gameSpawn=null;
    $("#gameArea").innerHTML=`<div class="game-finished"><b>${fa(score)} امتیاز!</b><p>آفرین! بازی تمام شد.</p><button class="btn btn-red" id="startGame">دوباره بازی کن</button></div>`;
    $("#startGame").onclick=startGame;
    $("#gameMessage").textContent="امتیاز در این نسخه فقط روی صفحه نمایش داده می‌شود.";
  }
  function startGame() {
    score=0; seconds=30; $("#score").textContent=fa(score); $("#timeLeft").textContent=fa(seconds);
    $("#gameMessage").textContent=""; $("#gameArea").innerHTML="";
    gameTimer=setInterval(()=>{seconds--;$("#timeLeft").textContent=fa(seconds);if(seconds<=0)finishGame();},1000);
    gameSpawn=setInterval(()=>{
      const area=$("#gameArea"); if(!area) return;
      const b=document.createElement("button"); b.className="fruit-target"; b.type="button"; b.setAttribute("aria-label","انار"); b.innerHTML='<img src="assets/game-pomegranate.png" alt="">';
      b.style.right=(4+Math.random()*78)+"%"; b.style.top=(5+Math.random()*68)+"%";
      b.onclick=()=>{score++;$("#score").textContent=fa(score);b.remove();};
      area.appendChild(b); setTimeout(()=>b.remove(),900);
    },650);
  }
  async function checkAdmin() {
    if(!user||!db) return;
    const {data,error}=await db.rpc("is_festival_admin");
    if(error||data!==true) { toast("این حساب دسترسی مالک ندارد."); return; }
    show("ownerModal"); loadAdmin();
  }
  async function loadAdmin() {
    const [users,missions,prizes,winners]=await Promise.all([
      db.from("profiles").select("id",{count:"exact",head:true}),
      db.from("mission_completions").select("id",{count:"exact",head:true}),
      db.from("prizes").select("*").order("created_at",{ascending:false}),
      db.from("winners").select("*").order("created_at",{ascending:false})
    ]);
    $("#adminStats").innerHTML=`<div><b>${fa(users.count||0)}</b><span>کاربر</span></div><div><b>${fa(missions.count||0)}</b><span>مأموریت تکمیل‌شده</span></div>`;
    $("#adminPrizes").innerHTML=(prizes.data||[]).map(x=>`<div class="admin-row"><span>${escapeHtml(x.title)} · ${x.is_published?"منتشرشده":"پیش‌نویس"}</span><button data-publish-prize="${x.id}" class="btn btn-outline">${x.is_published?"برداشتن انتشار":"انتشار"}</button></div>`).join("")||"جایزه‌ای ثبت نشده.";
    $("#adminWinners").innerHTML=(winners.data||[]).map(x=>`<div class="admin-row"><span>${escapeHtml(x.display_name)} — ${escapeHtml(x.prize_title)}</span><button data-publish-winner="${x.id}" class="btn btn-outline">${x.is_published?"برداشتن انتشار":"انتشار"}</button></div>`).join("")||"نتیجه‌ای ثبت نشده.";
  }
  $("#authOpen").onclick=()=>{show("authModal");};
  $("#gateAuth").onclick=()=>{show("authModal");};
  $("#logoutBtn").onclick=async()=>{await db?.auth.signOut();user=null;profile=null;setAuthUI();toast("از حساب خارج شدی.");};
  document.querySelectorAll("[data-close]").forEach(b=>b.onclick=()=>hide(b.dataset.close));
  document.querySelectorAll(".modal").forEach(m=>m.addEventListener("click",e=>{if(e.target===m)hide(m.id);}));
  document.querySelectorAll("[data-mode]").forEach(b=>b.onclick=()=>{
    authMode=b.dataset.mode; document.querySelectorAll("[data-mode]").forEach(x=>x.classList.toggle("active",x===b));
    $("#authTitle").textContent=authMode==="login"?"ورود به شب‌چراغ":"ساخت حساب شب‌چراغ";
    $("#authName").parentElement.classList.toggle("hidden",authMode==="login");
    $("#authSubmit").textContent=authMode==="login"?"ورود":"ثبت‌نام";
  });
  $("#authForm").onsubmit=async e=>{
    e.preventDefault(); if(!db) return configWarning();
    const phone=$("#authPhone").value.trim().replace(/[\\s()-]/g,""),password=$("#authPassword").value,name=$("#authName").value.trim();
    if(!/^\\+[1-9]\\d{7,14}$/.test(phone)){ $("#authMessage").textContent="شماره را با پیش‌شماره کشور وارد کن؛ نمونه: +989121234567"; return; }
    $("#authMessage").textContent="در حال بررسی...";
    let result;
    if(authMode==="signup") result=await db.auth.signUp({email,password,options:{data:{display_name:name||email.split("@")[0]}}});
    else result=await db.auth.signInWithPassword({email,password});
    if(result.error){$("#authMessage").textContent=errText(result.error);return;}
    if(authMode==="signup"&&!result.data.session){$("#authMessage").textContent="حساب ساخته شد؛ برای ورود بدون کد، تأیید شماره تلفن باید در تنظیمات سرویس غیرفعال باشد.";return;}
    user=result.data.user; localStorage.setItem("yalda_own_invite_id",user.id); await loadProfile(); await refreshInvite(); hide("authModal"); toast("خوش آمدی!"); if(pendingInvite) { $("#giftMessage").textContent="حالا پاکت را باز کن!"; $("#openGift").textContent="باز کردن پاکت هدیه"; }
  };
  $("#letterOpen").onclick=()=>{show("letterModal");};
  $("#copyInvite").onclick=copyInviteLink;
  $("#openGift").onclick=claimInvite;
  $("#letterForm").onsubmit=submitLetter;
  $("#letterInput").oninput=()=>{const n=$("#letterInput").value.trim().split(/\r?\n/).filter(x=>x.trim()).length;$("#lineCount").textContent=`${fa(n)} از ۵ خط`;};
  $("#gameOpen").onclick=openGame; $("#gameOpen2").onclick=openGame; $("#startGame").onclick=startGame;
  const fortunes=[{
    title:"غزل شمارهٔ ۱۸۳",
    poem:["دوش وقتِ سحر از غصّه نجاتم دادند","واندر آن ظلمتِ شب آبِ حیاتم دادند","بی‌خود از شعشعهٔ پرتوِ ذاتم کردند","باده از جامِ تجلّیِ صفاتم دادند","چه مبارک‌سحری بود و چه فرخنده‌شبی","آن شبِ قدر که این تازه‌براتم دادند","بعد از این رویِ من و آینهٔ وصفِ جمال","که در آن‌جا خبر از جلوهٔ ذاتم دادند","من اگر کامروا گشتم و خوش‌دل چه عجب؟","مستحق بودم و این‌ها به زکاتم دادند","هاتف آن روز به مژدهٔ این دولت داد","که بدان جور و جفا صبر و ثباتم دادند","این همه شهد و شکر کز سخنم می‌ریزد","اجرِ صبری‌ست کز آن شاخِ نباتم دادند","همّتِ حافظ و انفاسِ سحرخیزان بود","که ز بندِ غمِ ایّام نجاتم دادند"],
    meaning:"این غزل نویدبخش گشایش پس از روزهای دشوار است. پیامش این است که صبر و پایداری بی‌ثمر نمی‌ماند؛ پس اگر این روزها منتظر روشن‌شدن راهی هستی، امیدت را حفظ کن و با آرامش و تلاش ادامه بده. شادی و فرصت تازه می‌تواند از دل همین روزهای سخت پدیدار شود."
  }];
  function showFortune(){
    const f=fortunes[Math.floor(Math.random()*fortunes.length)];
    $("#fortunePoem").innerHTML=f.poem.map((line,i)=>`<span>${escapeHtml(line)}</span>${i%2===1?'<br>':''}`).join("");
    $("#fortuneInterpretation").textContent=f.meaning;
    $("#fortuneModal h2").textContent=f.title;
    show("fortuneModal");
  }
  $("#fortuneBtn").onclick=()=>{if(!user) return show("authModal");showFortune();};
  $("#newFortune").onclick=showFortune;
  $("#prizeForm").onsubmit=async e=>{e.preventDefault();const {error}=await db.from("prizes").insert({title:$("#prizeTitle").value,description:$("#prizeDesc").value,image_url:$("#prizeImage").value||null});if(error)return toast(errText(error));e.target.reset();toast("جایزه ثبت شد.");loadAdmin();};
  $("#winnerForm").onsubmit=async e=>{e.preventDefault();const {error}=await db.from("winners").insert({display_name:$("#winnerName").value,prize_title:$("#winnerPrize").value,note:$("#winnerNote").value||null});if(error)return toast(errText(error));e.target.reset();toast("نتیجه ثبت شد؛ برای نمایش عمومی آن را منتشر کن.");loadAdmin();};
  document.addEventListener("click",async e=>{
    const p=e.target.closest("[data-publish-prize]"); if(p){const {data}=await db.from("prizes").select("is_published").eq("id",p.dataset.publishPrize).single();const {error}=await db.from("prizes").update({is_published:!data.is_published}).eq("id",p.dataset.publishPrize);if(error)toast(errText(error));loadAdmin();refreshPublic();}
    const w=e.target.closest("[data-publish-winner]"); if(w){const {data}=await db.from("winners").select("is_published").eq("id",w.dataset.publishWinner).single();const {error}=await db.from("winners").update({is_published:!data.is_published}).eq("id",w.dataset.publishWinner);if(error)toast(errText(error));loadAdmin();refreshPublic();}
  });
  document.querySelectorAll("[data-panel]").forEach(b=>b.onclick=()=>{document.querySelectorAll("[data-panel]").forEach(x=>x.classList.toggle("active",x===b));document.querySelectorAll(".owner-panel").forEach(x=>x.classList.add("hidden"));$("#"+b.dataset.panel+"Panel").classList.remove("hidden");});
  const ownerLink=document.createElement("button"); ownerLink.className="owner-shortcut";ownerLink.textContent="⚙"; ownerLink.setAttribute("aria-label","تنظیمات"); ownerLink.title="تنظیمات";ownerLink.onclick=checkAdmin;$(".footer-inner").append(ownerLink);
  async function init(){
    setAuthUI();
    if(!db){toast("برای فعال‌شدن امکانات آنلاین، config.js را تنظیم کن.");return;}
    const {data}=await db.auth.getSession();user=data.session?.user||null;await loadProfile();await refreshPublic();await refreshMission();await refreshInvite();
    db.auth.onAuthStateChange(async(_event,session)=>{user=session?.user||null;if(user) localStorage.setItem("yalda_own_invite_id",user.id);await loadProfile();await refreshMission();await refreshInvite();});
  }
  if(pendingInvite) openGiftFromLink();
  init();
})();