// 鲸鲸启动！ — the whole console as one radial map.
// Level 0: the big one-click circle in the middle, every area of the bot as a small circle around it.
// Click a circle: it moves to the centre and its contents unfold around it — squares for facts, fields and
// actions, smaller circles for branches that go deeper (a chat, a persona…), and a wide panel where the
// original WeChatAgent page is the best tool (chat management, sticker library, connection setup).
// Every control inside a square is the console's own (data-path fields, data-action buttons, data-role,
// #save-role…), so saving, jobs and validation keep working through console.js unchanged.
export function createWhaleCenterUI({api,state,escapeHtml:esc,icon,header,empty,toast,modal,closeModal,confirmAction,runAction,renderPage,field,toggle,modeSelector,legacy}){
 const actions={
  'whale-start-all':['一键启动','依次检查微信客户端、登录、DSH 和服务，已经就绪的步骤会跳过。'],
  'whale-stop-all':['全部关闭','停止服务，关闭 DSH、语音程序和机器人的微信。你自己的微信不受影响。'],
  'whale-dsh-restart':['重启 DSH','停止服务，完整重开 DSH 并重新启动服务。插件改动后需要这一步。'],
  'whale-wechat-login':['打开并登录微信','打开机器人的微信并点击登录按钮，然后等待发送连接就绪。'],
  'whale-voice-restart':['重启语音服务','结束语音服务进程，等待 DSH 插件把它拉起来。'],
  'whale-call-restart':['重启来电监听','结束来电监听进程，等待它重新就绪。'],
  'whale-scout':['扫描新插件','在 B 站和插件目录里找新的鲸鱼娘插件，只读代码并写报告，不安装。'],
  'whale-plugin-apply':['应用插件改动','用 DSH 自带的命令行安装或卸载插件，然后完整重开 DSH。'],
  'whale-dsh-setup':['把插件装进 DSH','把微信插件（和语音组件，如果装了）登记到 DSH 的 desktop 配置里，然后完整重开 DSH。'],
  'whale-video-make':['生成并发布视频','DeepSeek 写文案，鲸鲸自己配音，火山引擎生成画面，合成后上传到 B 站小号。'],
  'whale-autoreply-run':['现在检查B站消息','立刻跑一轮自动回复：看有没有新的评论回复、@ 和私信。'],
  'whale-video-dry':['试运行视频流程','不调用火山引擎、不上传：用色卡代替画面，走一遍文案、配音和合成。'],
 };
 const pageState={overview:null,configs:{},path:[],panels:{},sessions:[],stickerPool:null,lastMount:0,configDirty:new Map(),hidden:[],finder:{query:'',scan:null,busy:false,error:'',chat:[],cands:[],thinking:false},balance:null,env:null};
 const TOP_UP_URL='https://platform.deepseek.com/top_up',API_KEYS_URL='https://platform.deepseek.com/api_keys';
 const blankFinder=()=>({query:'',scan:null,busy:false,error:'',chat:[],cands:[],thinking:false});
 const normalizeMap=m=>({hidden:Array.isArray(m?.hidden)?m.hidden:[],labels:m?.labels&&typeof m.labels==='object'?m.labels:{},order:Array.isArray(m?.order)?m.order:[],folders:Array.isArray(m?.folders)?m.folders:[]});
 pageState.mapState=normalizeMap(null);
 pageState.video={prompt:'',images:[],publish:true};
 let mapApi={};  // what the mounted map exposes to the page-level click handler (remove a circle, queue a plugin)
 const when=at=>at?new Date(at).toLocaleString('zh-CN',{hour12:false,month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
 const dotClass=s=>s==='ok'?'online':s==='warn'?'warning':'failed';
 const dot=s=>`<i class="dot ${dotClass(s)}"></i>`;
 const quota=(used,limit)=>limit?`${used} / ${limit}`:String(used);
 const busy=()=>state.job?.state==='running';
 const S=(ok,warn=false)=>ok?'ok':warn?'warn':'off';
 const plain=html=>String(html).replace(/<br\s*\/?>/g,' · ').replace(/<[^>]+>/g,'').replace(/\s+/g,' ').trim();
 const btn=(id,label,{primary=false}={})=>`<button class="button small ${primary?'primary':''}" data-whale-action="${id}" ${busy()?'disabled':''}>${esc(label)}</button>`;
 const act2=(file,label)=>`<button class="button small" data-whale-log="${esc(file)}">${esc(label)}</button>`;
 function videoMakerMarkup(b){
  const v=pageState.video;
  const blockers=[!b.video.enabled&&'「发视频」设置里关着',!b.video.keyConfigured&&'还没填火山引擎 Key',!b.video.voiceReady&&'语音服务没在线（配音要用）',!b.video.available&&'缺少 B站组件'].filter(Boolean);
  return `<p class="subtle">写清楚这条视频讲什么，再挑几张素材图（每张图生成一段画面，不选图则按文字生成两段）。旁白用鲸鲸自己的声音，文案和标题由 DeepSeek 按她的人格来写。</p>
  <div class="field"><label for="whale-video-prompt">要讲什么</label><textarea id="whale-video-prompt" rows="3" maxlength="1000" placeholder="例如：介绍我做的客户端「鲸鲸启动！」，说说一键启动、星图界面和插件安装，最后提醒大家去 GitHub 下载">${esc(v.prompt)}</textarea></div>
  <div class="field"><label>素材图片 <span class="subtle">${v.images.length?v.images.length+' 张':'可选'}</span></label>${v.images.length?`<ul class="whale-files">${v.images.map((p,i)=>`<li><span>${esc(p.split(/[\\/]/).pop())}</span><button type="button" class="whale-chip" data-whale-image-remove="${i}">去掉</button></li>`).join('')}</ul>`:''}<div class="button-row"><button type="button" class="button small" data-whale-pick-images>选择图片</button>${v.images.length?'<button type="button" class="button small" data-whale-images-clear>清空</button>':''}</div></div>
  <label class="whale-check-line"><input type="checkbox" id="whale-video-publish" ${v.publish?'checked':''}> 生成后直接发布到 B 站小号（不勾只生成文件）</label>
  <div class="button-row"><button type="button" class="button small primary" data-whale-video-make ${blockers.length||busy()?'disabled':''}>生成${v.publish?'并发布':''}</button><button type="button" class="button small" data-whale-video-dry ${!b.video.voiceReady||busy()?'disabled':''} title="不调用火山引擎、不上传：用色卡代替画面，走一遍配音和合成">试运行</button>${blockers.length?`<span class="subtle">${esc(blockers.join('；'))}</span>`:''}</div>`;
 }
 const act=(id,label,key='')=>`<button class="button small" data-action="${id}" ${key?`data-key="${esc(key)}"`:''} ${busy()?'disabled':''}>${esc(label)}</button>`;
 const link=(href,label)=>`<a class="button small" href="${href}">${esc(label)}</a>`;
 const sq=(id,title,status,body,foot='',size='s')=>({kind:'square',id,title,status,body,foot,size});
 const circle=(id,label,detail,status,children,iconName='info')=>({kind:'circle',id,label,detail,status,children,icon:iconName});
 const panel=(id,title,render,after)=>({kind:'panel',id,title,render,after});
 const chatKeys=()=>['private','groups'].flatMap(kind=>(state.draft?.wechat.whitelist[kind]??[]).map(id=>({kind,id:String(id),key:'wechat:'+(kind==='groups'?'group':'private')+':'+id})));
 const chatName=key=>state.names.get(key)??(key.includes(':group:')?'群聊 · ':'好友 · ')+key.slice(-4);

 // ---------- data ----------
 async function load(){
  pageState.overview=await api('/api/whale/overview');
  pageState.mapState=normalizeMap(pageState.overview.map);pageState.hidden=pageState.mapState.hidden;
  await loadForPath();
 }
 // data that only the opened component needs (its json settings, sessions, sticker pool, report)
 async function loadForPath(){
  const head=pageState.path[0];
  const wanted=head==='voice'?['call','voice']:head==='group'?['admin']:head==='moments'?['moments']:head==='bili'?['bili']:head==='publish'?['video']:head==='settings'?['components']:[];
  for(const name of wanted)if(!pageState.configs[name])pageState.configs[name]=await api('/api/whale/config?name='+name);
  if(head==='chats'&&!pageState.sessions.length){try{pageState.sessions=(await api('/api/sessions')).sessions??[];}catch{pageState.sessions=[];}}
  if(head==='stickers'&&!pageState.stickerPool){try{pageState.stickerPool=await api('/api/sticker-pool');}catch{pageState.stickerPool={count:0,waiting:0,legacyWaiting:0};}}
  if((head==='bili'||head==='scout')&&!pageState.report){try{pageState.report=await api('/api/whale/report');}catch{pageState.report=null;}}
 }

 // ---------- the tree ----------
 function whaleConfigSquare(name){
  const config=pageState.configs[name];
  return config?sq('cfg-'+name,config.title+'设置','ok',configCard(config),'','l'):sq('cfg-'+name,'设置','off','正在读取…');
 }
 function roots(){
  const m=pageState.mapState,base=baseRoots();
  const byId=new Map(base.map(n=>[n.id,n]));
  const inFolder=new Set(m.folders.flatMap(f=>f.items));
  const relabel=n=>m.labels[n.id]?{...n,label:m.labels[n.id],baseLabel:n.label}:n;
  const folderCircles=m.folders.map(f=>{
   const items=f.items.map(id=>byId.get(id)).filter(Boolean).map(relabel);
   const status=!items.length?'ok':items.some(n=>n.status==='off')?'off':items.some(n=>n.status==='warn')?'warn':'ok';
   return circle(f.id,f.name,items.length?items.length+' 个组件':'空文件夹，把组件拖进来',status,()=>items,'folder');
  });
  const list=[...base.filter(n=>!inFolder.has(n.id)).map(relabel),...folderCircles];
  const pos=new Map(m.order.map((id,i)=>[id,i]));
  return list.map((n,i)=>({n,k:pos.has(n.id)?pos.get(n.id):1000+i})).sort((a,b)=>a.k-b.k).map(x=>x.n);
 }
 function baseRoots(){
  const o=pageState.overview,w=o.wechat,v=o.voice,c=o.call,g=o.group,b=o.bili,d=state.draft;
  const dsh=w.services.find(s=>s.id==='dsh');
  const roles=state.roles??[];
  return [
   circle('wechat','微信',w.ready?'收发正常':w.bot.running?'等待登录或连接':'未打开',S(w.bot.running&&w.ready,w.bot.running),()=>[
    sq('bot','机器人的微信',S(w.bot.running,false),w.bot.running?'已打开'+(w.ready?'，已登录':'，等待登录'):'未打开',w.bot.running&&w.ready?'':btn('whale-wechat-login','打开并登录')),
    sq('own','你的个人微信',S(!w.other,true),w.other?'正在运行，它开着时机器人的微信打不开，请从托盘退出它':'没有运行'),
    ...w.services.filter(s=>s.id!=='dsh').map(s=>sq('svc-'+s.id,s.label,S(s.ready,w.servicesRunning),esc(s.detail??''))),
    sq('services','服务',S(w.ready,w.servicesRunning),w.servicesRunning?'服务在运行':'服务未启动',act(w.servicesRunning?'stop':'start',w.servicesRunning?'停止服务':'启动服务')+act('restart','重启并应用')),
    sq('account','账号',S(true),`昵称：${esc((d.account.nicknames??[]).join('、')||'未填')}<br>允许的聊天 ${chatKeys().length} 个`,link('#whale/chats','聊天')),
    sq('stats','消息统计',S(true),state.status?.stats?`本机缓存 <b>${state.status.stats.received+state.status.stats.sent}</b> 条<br>接收 ${state.status.stats.received} · 发出 ${state.status.stats.sent} · 待处理 ${state.status.stats.pending}<br>${state.status.stats.chats} 个聊天有记录`:'服务启动后统计'),
    sq('recent','最近记录',S(true),state.status?.recent?.length?state.status.recent.slice(0,6).map(m=>`<b>${esc(m.outgoing?'鲸鲸':(m.name||'聊天'))}</b> ${esc(String(m.text??'').slice(0,34))}`).join('<br>'):'还没有记录','','m'),
   ],'wechat'),
   circle('dsh','DSH',w.dsh.running?(dsh?.ready?'插件已连接':'插件未就绪'):'未打开',S(w.dsh.running&&(dsh?.ready??false),w.dsh.running),()=>[
    sq('app','DeepSeek Harness',S(w.dsh.running,false),w.dsh.running?'已打开':'未打开，一键启动会打开它',btn('whale-dsh-restart','重启 DSH')),
    sq('plugin','WeChatAgent 插件',S(dsh?.ready??false,w.dsh.running),esc(dsh?.detail??'未连接')+(w.dshRestartRequired?'<br><b>有改动等待重启 DSH</b>':'')),
    sq('model','模型',S(true),field('模型提供方标识','dsh.provider',{help:'与 DSH 中的 provider 标识一致。'})+field('模型标识','dsh.model',{help:'图片理解需要当前模型支持图片输入。'}),'','m'),
    sq('path','DSH 程序',S(true),field('DSH 程序位置','runtime.dshDesktop',{full:true,browse:'exe',placeholder:'选择 DeepSeek Harness.exe'}),'','m'),
   ],'dsh'),
   circle('voice','语音',v.daemon.healthy?(v.feiyu.healthy?'声音模型已加载':'等待声音模型'):o.components?.voice===false?'未加入一键启动':'未运行',S(v.daemon.healthy&&v.feiyu.healthy,v.daemon.running||v.daemon.healthy),()=>[
    sq('daemon','语音服务',S(v.daemon.healthy,v.daemon.running),v.daemon.healthy?'在线 · 端口 7865':v.daemon.running?'进程在，还没就绪':'未运行，DSH 插件会拉起',btn('whale-voice-restart','重启')),
    sq('feiyu','肥鱼声音模型',S(v.feiyu.healthy,true),v.feiyu.healthy?'已加载，风格 '+esc(v.feiyu.style):'第一次语音请求时自动加载，约 40 秒'),
    sq('today','今天',S(v.today.voice<v.today.voiceLimit,true),`语音 ${quota(v.today.voice,v.today.voiceLimit)}<br>唱歌 ${quota(v.today.sing,v.today.singLimit)}${v.singing?'<br><b>正在制作一首</b>':''}`),
    sq('last','最近',S(true),`<span class="whale-sq-mono">${esc((v.lastSing||'还没唱过').slice(0,80))}</span><br><span class="whale-sq-mono">${esc((v.lastBubble||'').slice(0,80))}</span>`),
    whaleConfigSquare('voice'),
    circle('call','通话',c.watcher.running?(c.enabled?'来电自动接听':'接听已关闭'):o.components?.call===false?'未加入一键启动':'监听未运行',S(c.watcher.running&&c.enabled,c.watcher.running),()=>[
     sq('watcher','来电监听',S(c.watcher.running,false),c.watcher.running?(c.watcher.ready?'就绪':'启动中')+(c.watcher.lastLine?'<br><span class="whale-sq-mono">'+esc(c.watcher.lastLine.slice(0,60))+'</span>':''):'未运行，DSH 插件会拉起',btn('whale-call-restart','重启')),
     sq('today','今天',S(true),`接听 ${quota(c.today.inbound,c.today.inboundLimit)}<br>拨出 ${quota(c.today.outbound,c.today.outboundLimit)}`),
     sq('recent','最近通话',S(true),c.recent.length?c.recent.slice(0,4).map(i=>`${i.kind==='in'?'接':'拨'} ${esc(i.who)} · ${when(i.at)}${i.seconds?` · ${i.seconds} 秒`:''}`).join('<br>'):'还没有通话'),
     whaleConfigSquare('call'),
    ],'call'),
   ],'voice'),
   circle('group','群管理',`踢人${g.kick?'开':'关'} · 好感度 ${g.members.length} 人`,S(true),()=>[
    sq('kick','踢人',S(g.kick,true),g.kick?`已开启 · 每天最多 ${g.kickLimit} 次 · 保护线 ${g.protect}`:'已关闭'),
    sq('affinity','好感度',S(true),g.members.length?g.members.slice(0,6).map(m=>`${esc(m.name)} <b>${m.score}</b>`).join('<br>'):'还没有记录；聊过天后鲸鲸会给每人记 0–100 分，默认 50'),
    sq('images','图片与表情包',S(true),`今天生成 ${g.images.today} 张图<br>自制表情包共 ${g.images.stickersMade} 张`,link('#whale/stickers','表情包库')),
    whaleConfigSquare('admin'),
   ],'group'),
   circle('moments','朋友圈',`今天 ${quota(g.moments.today,g.moments.limit)}`,S(g.moments.enabled,true),()=>[
    sq('today','今天',S(g.moments.enabled,true),`${quota(g.moments.today,g.moments.limit)} 条 · ${g.moments.visibility==='private'?'仅自己可见':'所有人可见'}`+(o.components?.moments===false?'<br>未加入一键启动':g.moments.spontaneous?`<br>自己想发就发：每天 ${g.moments.spontaneousPerDay} 条${g.moments.nextSlot?'，下一条约 '+when(g.moments.nextSlot):g.moments.planned?'，今天的发完了':'，时间等 DSH 开着时安排'}`:'<br>只在被要求或唱完歌时发')),
    sq('recent','最近',S(true),g.moments.recent.length?g.moments.recent.map(i=>`${when(i.at)} <span class="whale-sq-mono">${esc({sing:'唱歌',life:'聊天',daily:'日常',musing:'感悟',share:'分享'}[i.kind]??'')}</span> ${esc(i.text.slice(0,40))}`).join('<br>'):'还没发过'),
    whaleConfigSquare('moments'),
   ],'moments'),
   circle('bili','B站',b.loggedIn?'小号已登录':'小号未登录',S(b.loggedIn,true),()=>[
    sq('account','小号',S(b.loggedIn,true),b.loggedIn?'已登录 · 凭证 '+when(b.loginAt):'未登录，在 DSH 设置 → 刷B站 扫码'),
    sq('duty','刷B站',S(b.duty.peakValley,true),`定时刷${b.duty.peakValley?'开':'关'} · 每天 ${b.duty.perDay} 条 · 今天 ${b.duty.pickedToday} 条<br>只写报告，不改机器人；开关在 DSH 设置里`),
    sq('comments','评论',S(b.comment.enabled,true),`今天 ${quota(b.comment.today,b.comment.limit)}`+(b.comment.recent.length?'<br>'+b.comment.recent.map(i=>`<a href="https://www.bilibili.com/video/${esc(i.bvid)}" target="_blank" rel="noreferrer">${esc(i.bvid)}</a> ${esc(i.text.slice(0,30))}`).join('<br>'):''),'','m'),
    sq('autoreply','自动回复',S(b.autoReply.on&&b.autoReply.available,b.autoReply.available),(b.autoReply.on?`开着：${[b.autoReply.modes.replies&&'回复我的',b.autoReply.modes.at&&'@我的',b.autoReply.modes.dm&&'私信'].filter(Boolean).join('、')} · 每 ${b.autoReply.interval} 分钟看一次 · 今天 ${quota(b.autoReply.today,b.autoReply.limit)}`:'没开。在下面「B站评论设置」里勾选要自动回复的类型')+(b.autoReply.lastRun?`<br>上次检查 ${when(b.autoReply.lastRun)}`:'')+(b.autoReply.recent.length?'<br>'+b.autoReply.recent.map(r=>`<span class="whale-sq-mono">${esc(r.kind==='dm'?'私信':r.kind==='at'?'@':'回复')}</span> ${esc(r.who)}：${esc(r.text.slice(0,30))}${r.dry?'（试运行）':''}`).join('<br>'):''),b.autoReply.available?btn('whale-autoreply-run','现在检查')+act2('bili-autoreply.log','日志'):'','m'),
    whaleConfigSquare('bili'),
   ],'bili'),
   circle('publish','发视频',b.video.recent.length?`最近 ${b.video.recent[0].status==='published'?'已发布':b.video.recent[0].status==='failed'?'失败':b.video.recent[0].status==='making'?'制作中':'已生成'}`:'还没发过',S(b.video.keyConfigured&&b.video.enabled,b.video.available),()=>[
    sq('make','制作与发布',S(b.video.keyConfigured&&b.video.enabled&&b.video.voiceReady,true),videoMakerMarkup(b),'','xl'),
    sq('key','火山引擎 API Key',S(b.video.keyConfigured,true),(b.video.keyConfigured?'已保存，只存在这台电脑上。':'画面由火山引擎方舟的视频生成模型来画，需要你自己的 Key（按量付费）。')+`<div class="whale-key"><div class="row"><input type="password" id="whale-volc-key" placeholder="${b.video.keyConfigured?'重新粘贴以替换':'粘贴方舟 API Key'}" autocomplete="off" spellcheck="false" aria-label="火山引擎 API Key"><button type="button" class="button small primary" data-whale-video-key-save>保存</button></div><ol><li>打开 <a href="https://console.volcengine.com/ark" target="_blank" rel="noopener noreferrer">火山方舟控制台</a>，在「API Key 管理」创建一个 Key</li><li>在「开通管理」开通一个视频生成模型（Seedance 系列），把模型 ID 填进下面的「发视频」设置</li><li>没有素材图时按文字生成画面，有图时每张图生成一段</li></ol><span class="subtle" id="whale-volc-status"></span></div>`,'','m'),
    sq('recent','最近视频',S(b.video.recent.some(v=>v.status==='published'),true),`今天已发 ${quota(b.video.today,b.video.limit)}`+(b.video.recent.length?'<br>'+b.video.recent.map(v=>`${esc(when(v.at))} ${v.bvid?`<a href="https://www.bilibili.com/video/${esc(v.bvid)}" target="_blank" rel="noreferrer">${esc(v.bvid)}</a> `:''}${esc((v.title||'（未命名）').slice(0,24))} · ${esc(v.status==='published'?'已发布':v.status==='failed'?'失败：'+v.error.slice(0,40):v.status==='making'?'制作中':'已生成未发布')}${v.dry?'（试运行）':''}`).join('<br>'):'<br>还没有'),act2('bili-video.log','日志'),'m'),
    whaleConfigSquare('video'),
   ],'send'),
   circle('scout','插件周报',b.scout.latest?'最近 '+b.scout.latest:'还没有报告',S(b.scout.scheduled,true),()=>[
    sq('task','定时任务',S(b.scout.scheduled,true),b.scout.scheduled?'每周日 10:00，Claude 开着时运行':'没有定时任务'),
    sq('run','现在扫描',S(b.scout.available,true),'只读代码，不安装，大约两分钟',b.scout.available?btn('whale-scout','扫描'):''),
    sq('report','最近一份',S(!!b.scout.latest,true),pageState.report?.content?markdown(pageState.report.content):'还没有报告','','l'),
   ],'scout'),
   circle('chats','聊天',`${chatKeys().length} 个允许的聊天`,S(chatKeys().length>0,true),()=>[
    ...chatKeys().map(c=>chatCircle(c)),
    sq('add','添加聊天',S(true),'从电脑微信的好友和群聊里选择允许鲸鲸参与的聊天',`<button class="button small" data-add-chat-kind="groups">添加群聊</button><button class="button small" data-add-chat-kind="private">添加好友</button>`),
    panel('manage','聊天管理',()=>legacy.chats(),null),
   ],'chats'),
   circle('roles','人格',`${roles.length} 个 · 默认 ${esc(d.persona.default)}`,S(roles.length>0,true),()=>[
    ...roles.map(r=>circle('role:'+r.name,r.name,d.persona.default===r.name?'默认人格':'可指定给聊天',S(true),()=>roleChildren(r),'person')),
    sq('new','新建或导入',S(true),'新建一个人格，或导入已有的 Markdown 人格文件',`<button class="button small" id="new-role">新建</button><button class="button small" id="import-role">导入</button>`),
   ],'roles'),
   circle('stickers','表情包',`${d.wechat.stickers?.enabled===false?'发送已关闭':'可以发表情'}`,S(d.wechat.stickers?.enabled!==false,true),()=>[
    sq('send','发送',S(d.wechat.stickers?.enabled!==false,true),toggle('允许发送原生表情包','wechat.stickers.enabled','保存后生效。'),'','m'),
    sq('collect','收集',S(true),toggle('收集已允许聊天的表情','wechat.stickers.collectEnabled','只收集允许范围内的聊天；最多 50 张。')+toggle('好友与群聊共享同一表情池','wechat.stickers.shareEnabled','')+toggle('学习并复用表情标签','wechat.stickers.labelCache','')+(pageState.stickerPool?`<p class="subtle">已入池 ${pageState.stickerPool.count}/50 · 待评选 ${(pageState.stickerPool.waiting??0)+(pageState.stickerPool.legacyWaiting??0)}</p>`:''),'','l'),
    sq('cdn','下载来源',S(true),toggle('允许从腾讯下载缺失的表情包','wechat.media.allowStickerCdn','')+toggle('允许兼容旧版表情包地址','wechat.media.allowStickerCdnAlias',''),'','m'),
    circle('sources','图库来源','dsh-meme 图库与联网补图',S(true),()=>[
     panel('sources','来源与搜索',()=>{state.stickerSection='sources';return legacy.stickers();},null),
    ],'search'),
    panel('library','表情库',()=>{state.stickerSection='library';return legacy.stickers();},()=>legacy.afterStickers()),
   ],'stickers'),
   circle('abilities','能力','联网搜索 · 网页阅读 · DSH 工具',S(true),()=>[
    sq('search','联网搜索',S(d.wechat.search?.enabled===true,true),toggle('允许联网搜索','wechat.search.enabled','')+toggle('复用短期搜索缓存','wechat.search.cache','')+field('每轮回复最多搜索 / 次','wechat.search.maxSearchesPerTurn',{type:'number',min:1,max:3,step:1}),'','l'),
    sq('reader','网页阅读',S(d.wechat.webReader?.enabled!==false,true),toggle('网页阅读','wechat.webReader.enabled','发来公开链接并要求阅读、总结时，模型读取正文。'),'','m'),
    circle('dsh','DSH 工具授权','按聊天分配 DSH 工具',S(true),()=>[
     sq('about','说明',S(true),'每个聊天可以单独允许哪些 DSH 工具（鲸鲸的语音、唱歌、通话、B站工具都在这里授权）'),
     panel('grants','DSH 能力',()=>{state.capabilitySection='dsh';return legacy.capability();},null),
    ],'plug'),
    panel('catalog','能力目录',()=>legacy.extensions(),null),
   ],'abilities'),
   circle('settings','设置','回复方式 · 节奏 · 连接',S(true),()=>[
    circle('participation','群聊参与',d.wechat.wake_mode==='mention'?'唤醒后回复':'自然参与',S(true),()=>[
     sq('mode','默认方式',S(true),`<div id="behavior-mode">${modeSelector()}</div>`,'','l'),
     sq('wake','唤醒词',S(true),field('唤醒词','wechat.wake_words',{transform:'lines',placeholder:'小助手'}),'','m'),
     sq('nick','账号昵称',S(true),field('账号昵称提示','account.nicknames',{transform:'lines'}),'','m'),
    ],'chat'),
    circle('rhythm','回复节奏',`合并 ${((d.social.batch_ms??0)/1000).toFixed(1)} 秒`,S(true),()=>[
     sq('batch','合并与间隔',S(true),field('消息合并等待 / 秒','social.batch_ms',{type:'number',transform:'seconds',min:0,max:60,step:.1})+field('群聊回复最小间隔 / 秒','social.min_interval_ms',{type:'number',transform:'seconds',min:0,max:3600,step:1})+field('私聊回复最小间隔 / 秒','social.private_min_interval_ms',{type:'number',transform:'seconds',min:0,max:3600,step:.1}),'','l'),
     sq('caps','群回复上限',S(true),field('每分钟群回复上限 / 条','social.max_per_minute',{type:'number',min:1,max:1000,step:1})+field('每十分钟群回复上限 / 条','social.max_per_ten_minutes',{type:'number',min:1,max:10000,step:1}),'','m'),
    ],'sliders'),
    circle('proactive','主动聊天',d.wechat.proactive?.enabled?'已开启':'已关闭',S(d.wechat.proactive?.enabled===true,true),()=>[
     sq('on','开关',S(d.wechat.proactive?.enabled===true,true),toggle('启用定时主动聊天','wechat.proactive.enabled','还需在每个聊天里单独开启。')+toggle('允许使用热点与新梗资料','wechat.proactive.useSearch',''),'','m'),
     sq('what','内容方向',S(true),`<div class="field"><label for="field-proactive-mode">主动内容方向</label><select id="field-proactive-mode" data-path="wechat.proactive.mode">${[['mixed','问候、热点、新梗轮换'],['greeting','问候与生活关心'],['news','人设适合的实时热点'],['meme','人设适合的新梗 / meme']].map(([value,label])=>`<option value="${value}" ${d.wechat.proactive?.mode===value?'selected':''}>${label}</option>`).join('')}</select></div>`),
     sq('when','时间',S(true),field('允许开始时间','wechat.proactive.startTime',{type:'time'})+field('允许结束时间','wechat.proactive.endTime',{type:'time'}),'','m'),
     sq('gap','间隔',S(true),field('主动机会间隔 / 分钟','wechat.proactive.intervalMinutes',{type:'number',min:30,max:1440,step:1})+field('聊天至少安静 / 分钟','wechat.proactive.idleMinutes',{type:'number',min:5,max:1440,step:1})+field('随机延迟上限 / 分钟','wechat.proactive.jitterMinutes',{type:'number',min:0,max:60,step:1}),'','l'),
    ],'chat'),
    circle('context','上下文',d.wechat.context?.enabled?'自动压缩开':'自动压缩关',S(true),()=>[
     sq('ctx','上下文上限与压缩',S(true),toggle('启用空闲时自动压缩','wechat.context.enabled','')+field('默认上下文阈值 / token','wechat.context.maxTokens',{type:'number',min:4000,max:2000000,step:1})+field('聊天至少空闲 / 秒','wechat.context.idleSeconds',{type:'number',min:15,max:3600,step:1}),'','l'),
    ],'history'),
    circle('assistant','助手模式',`${(d.wechat.assistant?.administrators??[]).length} 位管理员`,S(true),()=>[
     sq('admins','管理员',S(true),field('管理员真实微信 ID','wechat.assistant.administrators',{transform:'lines',placeholder:'wxid_xxxxxxxxxxxxxx'}),`<button class="button small" id="choose-assistant-admin">从微信好友选择</button>`,'l'),
    ],'person'),
    circle('connections','连接',`端口 ${d.ports.weflow} / ${d.ports.onebot} / ${d.ports.adapter} / ${d.ports.dshPlugin}`,S(true),()=>[
     sq('ports','端口',S(true),field('读取服务端口','ports.weflow',{type:'number',min:1024,max:65535})+field('消息桥接端口','ports.onebot',{type:'number',min:1024,max:65535})+field('适配器状态端口','ports.adapter',{type:'number',min:1024,max:65535})+field('DSH 插件端口','ports.dshPlugin',{type:'number',min:1024,max:65535}),'','l'),
     sq('hook','发送组件',S(true),field('发送后端地址','hook.baseUrl',{full:true})+field('发送请求超时 / 秒','hook.requestTimeoutMs',{type:'number',transform:'seconds',min:1,max:5,step:.1})+field('回执等待超时 / 秒','hook.receiptTimeoutMs',{type:'number',transform:'seconds',min:1,max:18,step:.1})+field('并发发送上限','hook.maxConcurrentSends',{type:'number',min:1,max:4,step:1}),'','l'),
     sq('programs','程序位置',S(true),field('匹配微信程序位置','hook.wechatExecutable',{full:true,browse:'exe'})+field('Python 程序位置','runtime.python',{full:true,browse:'exe'}),'','l'),
     panel('reader','微信读取与连接',()=>legacy.connections(),null),
    ],'plug'),
    circle('diagnostics','诊断与维护','检查、修复、日志',S(true),()=>[
     sq('checks','检查',S(true),'只读检查，不改任何东西',act('hook-check','检查发送连接')+act('reader-check','检查读取配置')),
     sq('open','打开程序',S(true),'打开匹配微信或 DSH',act('wechat-open','打开微信')+act('dsh-open','打开 DSH')),
     sq('protect','客户端保护',S(true),'对项目的微信目录加写保护，停用其更新程序',act('hook-pin','开启')+act('hook-unpin','解除')),
     sq('build','发送组件',S(true),'用已有源码和 C++ 工具重新构建原生发送组件；平时不需要',act('hook-build','构建')),
     sq('console','控制台',S(true),'应用本身的操作',`<button class="button small" data-layout-control="activity-button">上次操作结果</button><button class="button small" data-layout-control="check-updates">检查更新</button><button class="button small" data-layout-control="quit-console">退出控制台</button>`),
     sq('env','运行环境',S(true),'验证内置的 Node、Python 和读取依赖',act('setup','验证')),
     panel('recover','端口与进程排查',()=>{state.settingsSection='diagnostics';return legacy.diagnostics();},null),
    ],'tool'),
    whaleConfigSquare('components'),
    sq('appearance','外观',S(true),'主题与背景图片',`<button class="button small" data-layout-control="theme-button">切换主题</button><button class="button small" data-layout-control="appearance-button">背景图片</button>`),
   ],'settings'),
   circle('logs','日志','各组件的记录',S(true),()=>[
    ...[['sing.log','唱歌'],['bubble.log','语音气泡'],['daemon.log','语音服务'],['calls.log','通话'],['watch.log','来电监听'],['moments.log','朋友圈'],['admin.log','群管理'],['bili.log','B站评论'],['duty.log','刷B站'],['restart-all.log','DSH 重启']].map(([file,label])=>sq('log-'+file,label,S(true),file,`<button class="button small" data-whale-log="${file}">查看</button>`)),
    panel('service','WeChatAgent 服务日志',()=>legacy.logs(),null),
   ],'logs'),
   ...pluginCircles(o),
  ];
 }
 function pluginCircles(o){
  return (o.plugins??[]).map(p=>{
   const status=p.pending?'warn':p.loaded?'ok':p.installed?'warn':'off';
   const detail=p.pending==='remove'?'正在卸载':p.pending==='add'?'正在安装':p.loaded?'已加载'+(p.version?' v'+p.version:''):p.installed?'已安装，等 DSH 重开':'不在 DSH 里';
   const findings=Object.entries(p.findings??{});
   const label=(p.title&&p.title!==p.name)?p.title:p.name.split('/').pop();
   return circle('plugin:'+p.name,label,detail,status,()=>[
    sq('about','来源',S(true),`${esc(p.description||'（没有简介）')}<br><a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.repo)}</a>${p.version?' · v'+esc(p.version):''}${p.installedAt?'<br>安装于 '+when(p.installedAt):''}`,'','m'),
    sq('scan','安装前扫描',S(p.verdict==='clean',p.verdict==='review'),p.verdict==='clean'?'代码里没有发现需要注意的地方'+(findings.length?'<br>'+findings.map(([k,v])=>esc(k.split(':')[1]+' '+v.join(' '))).join('<br>'):''):p.verdict==='review'?'有需要人看的地方：'+findings.map(([k,v])=>esc(k.split(':')[1]+' '+v.join(' '))).join('；'):'没有扫描记录'),
    sq('state','状态',S(p.loaded,p.installed),p.loaded?'DSH 已加载这个插件':p.installed?'已在 profile 里，重开 DSH 后生效':'不在 DSH 的 profile 里',p.installed&&!p.loaded?btn('whale-dsh-restart','重启 DSH'):''),
    sq('remove','卸载',S(true),'从 DSH 的 profile 里移除并完整重开 DSH，大约一到两分钟',`<button class="button small danger" data-whale-plugin-remove="${esc(p.name)}" ${busy()?'disabled':''}>卸载插件</button>`),
   ],'plug');
  });
 }
 function chatCircle(c){
  const d=state.draft,key=c.key,session=pageState.sessions.find(s=>s.conversationKey===key);
  const workMode=d.wechat.workModes?.[key]??'social',mode=d.wechat.chatModes?.[key]??(workMode==='assistant'?'mention':d.wechat.wake_mode);
  const persona=d.persona.chats?.[key]??d.persona.default;
  const feature=(f)=>{const settings=d.wechat[f]??{},own=Object.hasOwn(settings.chats??{},key),value=settings.chats?.[key];if(f==='proactive')return settings.enabled===true&&value===true;if(f==='context')return settings.enabled===true&&value!==0;return own?value===true:(f==='stickers'?settings.enabled!==false:settings.enabled===true);};
  return circle('chat:'+key,chatName(key),(c.kind==='groups'?'群聊':'好友')+' · '+(workMode==='assistant'?'助手模式':mode==='mention'?'唤醒后回复':'自然参与'),S(true),()=>[
   sq('facts','概况',S(true),`${c.kind==='groups'?'群聊':'好友'} · ${workMode==='assistant'?'助手模式':'聊天模式'}<br>人格：<b>${esc(persona)}</b><br>会话：${session?(session.running?'任务执行中':'已建立'):'等待初始化'}${session?.contextTokens?`<br>上下文 ${Number(session.contextTokens).toLocaleString()} token`:''}`,`<button class="button small" data-chat-settings="${esc(key)}">设置此聊天</button>`),
   sq('persona','人格',S(true),`<div class="field"><label for="whale-persona-${esc(c.id)}">这个聊天用的人格</label><select id="whale-persona-${esc(c.id)}" data-path="persona.chats.${esc(key)}"><option value="">跟随默认（${esc(d.persona.default)}）</option>${(state.roles??[]).map(r=>`<option value="${esc(r.name)}" ${d.persona.chats?.[key]===r.name?'selected':''}>${esc(r.name)}</option>`).join('')}</select></div>`),
   sq('features','能力',S(true),[['search','联网搜索'],['stickers','表情发送'],['proactive','主动聊天'],['context','上下文压缩']].map(([f,label])=>`${dot(feature(f)?'ok':'off')} ${label}：${feature(f)?'开':'关'}`).join('<br>')+'<br><span class="subtle">在「设置此聊天」里逐项修改</span>'),
   sq('session','会话',S(!!session,true),session?`${session.running?'任务执行中':'已建立'}${session.name?'<br>'+esc(session.name):''}`:'还没有会话',act('sessions-configure','同步会话名称',key)+(session?act('sessions-compact','压缩上下文',key):'')),
   sq('remove','移出允许列表',S(true),'移出后鲸鲸不再读取或回复这个聊天，保存设置后生效',`<button class="button small" data-remove-id="${esc(c.id)}" data-chat-kind="${c.kind}">移出</button>`),
  ],c.kind==='groups'?'users':'person');
 }
 function roleChildren(r){
  const d=state.draft;state.selectedRole=r.name;
  const content=state.roleDrafts.get(r.name)?.content??r.content;
  const used=chatKeys().filter(c=>(d.persona.chats?.[c.key]??d.persona.default)===r.name).map(c=>chatName(c.key));
  return [
   sq('edit','人格内容',S(true),`<textarea class="role-editor whale-role-editor" id="role-content" aria-describedby="role-save-help">${esc(content)}</textarea><div class="whale-role-meta"><span class="subtle" id="role-char-count">${content.length} 字</span><span class="subtle" id="role-edit-status" role="status">${state.roleDrafts.has(r.name)?'有未保存的修改':'已保存'}</span></div><div id="role-save-error" class="inline-error" role="alert"></div>`,`<button class="button small primary" id="save-role" ${state.roleDrafts.has(r.name)?'':'disabled'}>保存人格</button><button class="button small" id="set-default-role" ${d.persona.default===r.name?'disabled':''}>${d.persona.default===r.name?'已是默认':'设为默认'}</button><button class="button small danger" id="delete-role">删除</button>`,'xl'),
   sq('used','用于',S(used.length>0,true),used.length?used.map(esc).join('<br>'):'暂无聊天使用这个人格'),
   sq('category','分类',S(true),legacy.personaControl(r.name)),
  ];
 }
 function resolve(path){
  let list=roots(),node=null,crumbs=[];
  for(const id of path){
   const next=list.find(n=>n.id===id&&n.kind==='circle');
   if(!next)break;
   node=next;crumbs.push({id,label:node.label});
   list=typeof node.children==='function'?node.children():node.children;
  }
  return {node,children:node?list:[],crumbs,roots:roots()};
 }
 function centreState(o){
  if(busy())return {mode:'busy',title:(actions[state.job.action]?.[0]??'操作')+'中',sub:'完成后自动更新'};
  const w=o.wechat,v=o.voice,allUp=w.ready&&v.daemon.healthy,anyUp=w.bot.running||w.dsh.running||w.servicesRunning;
  if(allUp)return {mode:'on',title:'鲸鲸在线',sub:'点击全部关闭'};
  if(anyUp)return {mode:'partial',title:'一键启动',sub:'补齐未就绪的步骤'};
  return {mode:'off',title:'一键启动',sub:w.other?'先退出你自己的微信':'机器人已关闭'};
 }

 // ---------- markup ----------
 const STATUS_TEXT={ok:'正常',warn:'注意',off:'未运行'};
 const WHALE_SPRITE=`<svg class="whale-sprite" aria-hidden="true" width="0" height="0"><defs>
<symbol id="wi-wechat" viewBox="0 0 24 24"><path d="M9.5 4.5c-3.6 0-6.5 2.4-6.5 5.4 0 1.7.9 3.2 2.3 4.2L4.6 17l3-1.4c.6.2 1.2.3 1.9.3"/><path d="M14.5 8.5c3.3 0 6 2.1 6 4.8 0 1.5-.8 2.8-2 3.7l.6 2.5-2.7-1.3c-.6.2-1.2.3-1.9.3-3.3 0-6-2.1-6-4.8s2.7-5.2 6-5.2z"/></symbol>
<symbol id="wi-dsh" viewBox="0 0 24 24"><rect x="6.5" y="6.5" width="11" height="11" rx="2.2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 3.5v3M15 3.5v3M9 17.5v3M15 17.5v3M3.5 9h3M3.5 15h3M17.5 9h3M17.5 15h3"/></symbol>
<symbol id="wi-voice" viewBox="0 0 24 24"><path d="M4 11v2M7.5 8v8M11 5v14M14.5 8v8M18 10v4M21.5 11.5v1"/></symbol>
<symbol id="wi-call" viewBox="0 0 24 24"><path d="M6.6 3.8 9 3.3c.5-.1 1 .2 1.2.7l1.3 3.2c.2.5 0 1-.4 1.3l-1.7 1.3c1.1 2.4 3 4.3 5.4 5.4l1.3-1.7c.3-.4.9-.6 1.3-.4l3.2 1.3c.5.2.8.7.7 1.2l-.5 2.4c-.1.7-.7 1.2-1.4 1.2C11.5 19.9 4.1 12.5 3.8 5.2c0-.7.5-1.3 1.2-1.4z"/></symbol>
<symbol id="wi-group" viewBox="0 0 24 24"><path d="M12 3.5 5 6v5.2c0 4.4 3 8.3 7 9.3 4-1 7-4.9 7-9.3V6z"/><path d="m9 12 2 2 4-4.5"/></symbol>
<symbol id="wi-moments" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3"/><path d="M12 3.5v5M20.5 12h-5M12 20.5v-5M3.5 12h5"/></symbol>
<symbol id="wi-bili" viewBox="0 0 24 24"><rect x="3.5" y="7" width="17" height="12" rx="3"/><path d="M8 4.5 10 7M16 4.5 14 7"/><path d="m10.5 10.5 4 2.5-4 2.5z"/></symbol>
<symbol id="wi-scout" viewBox="0 0 24 24"><path d="M12 12 18.5 6.5"/><circle cx="12" cy="12" r="1.6"/><path d="M4.5 12a7.5 7.5 0 0 0 7.5 7.5"/><path d="M12 4.5A7.5 7.5 0 0 1 19.5 12"/><path d="M8 12a4 4 0 0 0 4 4"/></symbol>
<symbol id="wi-chats" viewBox="0 0 24 24"><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 3.5V16A2.5 2.5 0 0 1 4 13.5z"/><circle cx="9" cy="10" r=".9"/><circle cx="12" cy="10" r=".9"/><circle cx="15" cy="10" r=".9"/></symbol>
<symbol id="wi-roles" viewBox="0 0 24 24"><path d="M5 5.5c2.3-1 4.7-1 7-.3 2.3-.7 4.7-.7 7 .3v6.3c0 4.5-3 7.6-7 8.7-4-1.1-7-4.2-7-8.7z"/><path d="M9 10h.01M15 10h.01M9.5 14c1.5 1.3 3.5 1.3 5 0"/></symbol>
<symbol id="wi-stickers" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M8.5 14c1.8 2.3 5.2 2.3 7 0M9 9.5h.01M15 9.5h.01"/></symbol>
<symbol id="wi-abilities" viewBox="0 0 24 24"><path d="M12 3.5 13.8 9l5.5 1.8-5.5 1.8L12 18l-1.8-5.4L4.7 10.8 10.2 9z"/><path d="M19 3.5v3M20.5 5h-3M5 17.5v3M6.5 19h-3"/></symbol>
<symbol id="wi-settings" viewBox="0 0 24 24"><path d="M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9"/><circle cx="15" cy="7.5" r="2.2"/><circle cx="9" cy="16.5" r="2.2"/></symbol>
<symbol id="wi-logs" viewBox="0 0 24 24"><path d="M7 3.5h7l4 4V19a1.5 1.5 0 0 1-1.5 1.5h-9.5A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5z"/><path d="M14 3.5v4h4M8.5 11h7M8.5 14h7M8.5 17h4"/></symbol>
<symbol id="wi-folder" viewBox="0 0 24 24"><path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><path d="M3.5 11h17"/></symbol>
<symbol id="wi-tail" viewBox="0 0 120 80"><path d="M60 78C52 50 34 34 6 30c20-10 40-6 54 14 14-20 34-24 54-14-28 4-46 20-54 48z"/></symbol>
</defs></svg>`;
 const OWN_ICONS=new Set(['wechat','dsh','voice','call','group','moments','bili','scout','chats','roles','stickers','abilities','settings','logs','folder']);
 const wicon=name=>OWN_ICONS.has(name)?`<svg aria-hidden="true"><use href="#wi-${name}"></use></svg>`:icon(name);
 const nodeMarkup=(n,cls,attr)=>`<button class="whale-node ${cls}" ${attr} data-status="${n.status}" aria-label="${esc(n.label)}：${esc(n.detail)}">${cls.startsWith('whale-root')?`<i class="whale-x" title="${n.id.startsWith('plugin:')?'卸载插件':'移出地图'}" aria-hidden="true">×</i>`:''}<i class="dot ${dotClass(n.status)}"></i>${wicon(n.icon??'info')}<strong>${esc(n.label)}</strong><span>${esc(n.detail)}</span></button>`;
 function mapPage(o){
  const centre=centreState(o);
  return WHALE_SPRITE+`<div class="whale-map" id="whale-map" data-mode="${centre.mode}">
   <div class="whale-grip" aria-hidden="true"></div>
   <div class="whale-glow" aria-hidden="true"></div>
   <svg class="whale-watermark" aria-hidden="true"><use href="#wi-tail"></use></svg>
   <div class="whale-stars" id="whale-stars" aria-hidden="true"></div>
   <svg class="whale-lines" aria-hidden="true"></svg>
   <button class="whale-centre" id="whale-centre" data-hub-mode="${centre.mode}" ${centre.mode==='busy'?'disabled':''} aria-label="${esc(centre.title)}"><span class="whale-wave"></span><span class="whale-wave"></span><span class="whale-centre-halo"></span><span class="whale-centre-ticks"></span><span class="whale-centre-orbit"><i></i></span><span class="whale-centre-ring"></span><span class="whale-centre-face"><span class="whale-centre-sheen"></span><strong>${esc(centre.title)}</strong><span>${esc(centre.sub)}</span></span></button>
   ${roots().map(n=>nodeMarkup(n,'whale-root'+(pageState.hidden.includes(n.id)?' is-removed':''),`data-node="${n.id}"`)).join('')}
   <div class="whale-squares" id="whale-squares"></div>
   <nav class="whale-crumbs" id="whale-crumbs" aria-label="位置" hidden></nav>
   <div class="whale-tip" id="whale-tip" hidden role="tooltip"></div>
   <p class="whale-job" id="whale-job" hidden></p>
   <div class="whale-mascot" id="whale-mascot"><button type="button" class="whale-pet" id="whale-pet" aria-label="小鲸鱼：显示余额与搜索栏"><img src="/whale-pet/DSniang1.png" alt=""><img class="whale-pet-rua" src="/whale-pet/rua.gif" alt="" hidden></button><div class="whale-mascot-side"><div class="whale-bubble" id="whale-bubble">${esc(mascotLine(centre))}</div></div></div>
   <div class="whale-tray" id="whale-tray"><div class="whale-finder" id="whale-finder"><div class="whale-finder-pop" id="whale-finder-pop" hidden></div><label class="whale-finder-box">${icon('search')}<input id="whale-find" type="search" placeholder="输入链接添加组件，或直接提问" autocomplete="off" spellcheck="false" aria-label="搜索组件或粘贴 GitHub 链接"><kbd>↵</kbd></label></div><div class="whale-balance" id="whale-balance" hidden></div></div>
   <p class="whale-map-hint" id="whale-map-hint">悬停预览 · 点击展开 · Esc 返回上一层 · 点小鲸鱼看余额和搜索（/）</p>
   <div class="whale-chatmode" id="whale-chatmode" hidden>
    <div class="wc-backdrop" id="wc-backdrop"></div>
    <div class="wc-column" role="dialog" aria-label="对话栏">
     <div class="wc-pet" aria-hidden="true"><img src="/whale-pet/DSniang1.png" alt=""></div>
     <div class="wc-notice" id="wc-notice" hidden></div>
     <div class="wc-log" id="wc-log"></div>
     <div class="wc-box">
      <div class="wc-tags" id="wc-tags"></div>
      <div class="wc-input-row"><button type="button" class="wc-pill" id="wc-pill" hidden></button><textarea id="wc-input" rows="1" placeholder="输入链接添加组件，或直接提问" spellcheck="false"></textarea><button type="button" class="wc-send" id="wc-send" aria-label="发送">${icon('send')}</button></div>
      <div class="wc-status" id="wc-status"></div>
     </div>
    </div>
   </div>
   <button type="button" class="whale-feedback" id="whale-feedback" title="反馈问题或建议">${icon('chat')}<span>反馈</span></button>
   <div class="whale-legend" aria-hidden="true"><span><i class="dot online"></i>正常</span><span><i class="dot warning"></i>注意</span><span><i class="dot failed"></i>未运行</span><button type="button" class="whale-theme" data-layout-control="theme-button">${icon('moon')}主题</button></div>
  </div>`;
 }
 const mascotLine=c=>c.mode==='on'?'鲸鲸在线，群里随时叫我~':c.mode==='busy'?'正在起床中，等我一下…':c.mode==='partial'?'还有几个组件没醒，点中间的圆补一下':'鲸鲸睡着了，点中间的圆叫醒我';
 function tipFor(target){
  const o=pageState.overview;
  if(target==='centre'){
   const c=centreState(o),w=o.wechat;const up=[w.bot.running&&'微信',w.dsh.running&&'DSH',w.servicesRunning&&'服务',o.voice.daemon.healthy&&'语音'].filter(Boolean);
   return `<strong>${esc(c.title)}</strong><p>${esc(c.sub)}</p><p class="whale-tip-facts">${up.length?'在线：'+up.join('、'):'没有组件在运行'}</p><em>${c.mode==='on'?'点击全部关闭':c.mode==='busy'?'正在操作':'点击一键启动'}</em>`;
  }
  const n=target;if(!n)return '';
  const children=typeof n.children==='function'?n.children():n.children??[];
  const facts=children.filter(c=>c.kind!=='panel').slice(0,4).map(c=>`<li>${dot(c.status)}${esc(c.kind==='circle'?c.label:c.title)}${c.kind==='circle'?'：'+esc(c.detail):'：'+esc(plain(c.body).slice(0,40))}</li>`).join('');
  return `<strong>${esc(n.label)}<span class="status-tag ${n.status==='ok'?'ok':n.status==='warn'?'warn':'muted'}">${STATUS_TEXT[n.status]}</span></strong><p>${esc(n.detail)}</p>${facts?`<ul class="whale-tip-facts">${facts}</ul>`:''}<em>点击展开 ${children.length} 项</em>`;
 }

 // ---------- layout engine ----------
 let mapTimer=null;
 const SIZES={s:[188,140],m:[232,200],l:[300,250],xl:[440,330]};
 async function mountMap(){
  const map=document.getElementById('whale-map');if(!map)return;
  const svg=map.querySelector('.whale-lines'),squares=document.getElementById('whale-squares'),centre=document.getElementById('whale-centre'),crumbsEl=document.getElementById('whale-crumbs'),tip=document.getElementById('whale-tip');
  let rootEls=[...map.querySelectorAll('.whale-root')];
  const visibleRoots=()=>rootEls.filter(el=>!el.classList.contains('is-removed'));
  const place=(el,x,y,w,h=w)=>{el.style.translate=`${Math.round(x-w/2)}px ${Math.round(y-h/2)}px`;el.style.width=w+'px';el.style.height=h+'px';};
  const curve=(x1,y1,x2,y2,bend)=>{const mx=(x1+x2)/2,my=(y1+y2)/2,dx=x2-x1,dy=y2-y1;return `M${x1} ${y1} Q${mx-dy*bend} ${my+dx*bend} ${x2} ${y2}`;};
  const line=(x1,y1,x2,y2,cls,bend=0.18,id='')=>`<path d="${curve(x1,y1,x2,y2,bend)}" class="${cls}" ${id?`data-link="${id}"`:''}></path>`;
  // outer-ring links thread through the gaps of the rings inside them: a Catmull-Rom spline through the gap points
  const spline=pts=>{let d=`M${pts[0].x} ${pts[0].y}`;for(let i=0;i<pts.length-1;i++){const p0=pts[i-1]??pts[i],p1=pts[i],p2=pts[i+1],p3=pts[i+2]??p2;d+=` C${(p1.x+(p2.x-p0.x)/6).toFixed(1)} ${(p1.y+(p2.y-p0.y)/6).toFixed(1)} ${(p2.x-(p3.x-p1.x)/6).toFixed(1)} ${(p2.y-(p3.y-p1.y)/6).toFixed(1)} ${p2.x} ${p2.y}`;}return d;};
  const linkPath=(x1,y1,x2,y2,bend,via=[])=>via.length?spline([{x:x1,y:y1},...via,{x:x2,y:y2}]):curve(x1,y1,x2,y2,bend);
  // rings around the hub: one ring until it is full, then an inner ring is added and the extra circles sit on an
  // outer ring at the gaps of the ring inside, so their links pass between the inner circles
  function ringPlan(n,R,Ry,rNode,rBig,Rmax=R,Rymax=Ry){
   const spacing=rNode+22,step=rNode+20,minRy=rBig/2+rNode/2+18;
   const cap=(rx,ry)=>Math.max(3,Math.floor(2*Math.PI*Math.sqrt((rx*rx+ry*ry)/2)/spacing));
   // equal spacing along the ellipse's arc (equal angles would crowd the flatter sides)
   const arcAngles=(rx,ry,count)=>{const N=720,len=[0];for(let i=1;i<=N;i++){const a0=-Math.PI/2+(i-1)*2*Math.PI/N,a1=-Math.PI/2+i*2*Math.PI/N;len.push(len[i-1]+Math.hypot(rx*(Math.cos(a1)-Math.cos(a0)),ry*(Math.sin(a1)-Math.sin(a0))));}const total=len[N];return Array.from({length:count},(_,k)=>{const target=k*total/Math.max(1,count);let i=0;while(i<N-1&&len[i+1]<target)i++;return -Math.PI/2+i*2*Math.PI/N;});};
   // one ring keeps the usual size; with more rings the outer one uses all the room the window gives
   const build=K=>Array.from({length:K},(_,k)=>[(K>1?Rmax:R)-(K-1-k)*step*1.25,(K>1?Rymax:Ry)-(K-1-k)*step]);
   const fits=radii=>{let total=0,prev=Infinity;for(const [rx,ry] of radii){const c=Math.min(cap(rx,ry),prev);total+=c;prev=c;}return total>=n;};
   let radii=build(1);
   for(let K=2;K<=4&&!fits(radii);K++){const next=build(K);if(next[0][1]<minRy)break;radii=next;}
   const rings=[];let rest=n,prev=Infinity;
   radii.forEach(([rx,ry],k)=>{const last=k===radii.length-1;const c=last?rest:Math.min(rest,cap(rx,ry),prev);
    // a ring that must hold more than fits (the window is too short for another ring) uses smaller circles
    const size=c>cap(rx,ry)?Math.max(54,Math.floor(2*Math.PI*Math.sqrt((rx*rx+ry*ry)/2)/c)-12):rNode;
    rings.push({rx,ry,count:c,size,angles:[],via:[]});rest-=c;prev=c;});
   const gapsOf=angles=>angles.map((a,i)=>{const b=angles[(i+1)%angles.length];let d=b-a;if(d<=0)d+=2*Math.PI;return a+d/2;});
   const nearest=(angles,a)=>angles.reduce((best,g)=>{const d=Math.abs(Math.atan2(Math.sin(g-a),Math.cos(g-a)));return d<best.d?{g,d}:best;},{g:a,d:Infinity}).g;
   rings.forEach((ring,ri)=>{
    const inner=ri?rings[ri-1].angles:[];
    const gaps=gapsOf(inner);
    if(!ri||!gaps.length){ring.angles=arcAngles(ring.rx,ring.ry,ring.count);ring.via=ring.angles.map(()=>[]);return;}
    // sit at the gaps of the ring inside when there are enough of them; otherwise spread evenly and still route through the nearest gap
    ring.angles=ring.count<=gaps.length?Array.from({length:ring.count},(_,j)=>gaps[Math.round(j*gaps.length/ring.count)%gaps.length]):arcAngles(ring.rx,ring.ry,ring.count);
    ring.via=ring.angles.map(a=>rings.slice(0,ri).map(r=>{const g=nearest(gapsOf(r.angles),a);return [r.rx*Math.cos(g),r.ry*Math.sin(g)];}));
   });
   return rings;
  }
  // push overlapping boxes apart (per axis, smallest overlap first); fixed boxes are obstacles that never move
  function separate(items,W,H,gap){
   const clamp=b=>{if(b.fixed)return;b.x=Math.max(b.w/2+12,Math.min(W-b.w/2-12,b.x));b.y=Math.max(b.h/2+12,Math.min(H-b.h/2-12,b.y));};
   items.forEach(clamp);
   for(let iter=0;iter<48;iter++){
    let moved=false;
    for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++){
     const a=items[i],b=items[j];if(a.fixed&&b.fixed)continue;
     const ox=(a.w+b.w)/2+gap-Math.abs(a.x-b.x),oy=(a.h+b.h)/2+gap-Math.abs(a.y-b.y);
     if(ox<=0||oy<=0)continue;moved=true;
     const wa=a.fixed?0:b.fixed?1:0.5,wb=1-wa;
     if(ox<oy){const s=a.x<=b.x?-1:1;a.x+=s*ox*wa;b.x-=s*ox*wb;}else{const s=a.y<=b.y?-1:1;a.y+=s*oy*wa;b.y-=s*oy*wb;}
    }
    items.forEach(clamp);
    if(!moved)break;
   }
  }
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  // ambient motion: every satellite drifts on its own slow orbit, links follow and carry a travelling spark
  const base=new Map();  // nodeId -> {x,y,r,bend,phase,speed}
  let driftFrame=0,driftOn=false;
  function drift(now){
   driftFrame=0;
   if(!document.getElementById('whale-map')){return;}
   if(driftOn&&!pageState.path.length&&!reduced){
    const cx0=map.clientWidth/2,cy0=map.clientHeight/2,t=now/1000;
    let sparks='';
    for(const el of rootEls){
     const b=base.get(el.dataset.node);if(!b||(drag&&drag.el===el))continue;
     const x=b.x+Math.sin(t*b.speed+b.phase)*7,y=b.y+Math.cos(t*b.speed*0.8+b.phase)*5;
     el.style.translate=`${Math.round(x-b.r)}px ${Math.round(y-b.r)}px`;
     const path=svg.querySelector(`[data-link="${el.dataset.node}"]`);
     if(path){path.setAttribute('d',linkPath(cx0,cy0,x,y,b.bend+Math.sin(t*0.5+b.phase)*0.05,b.via));
      if(el.dataset.status==='ok'){const len=path.getTotalLength(),p=path.getPointAtLength(((t*60+b.phase*40)%len));sparks+=`<circle class="whale-spark" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.2"></circle>`;}}
    }
    let layer=svg.querySelector('.whale-sparks');if(!layer){layer=document.createElementNS('http://www.w3.org/2000/svg','g');layer.setAttribute('class','whale-sparks');svg.appendChild(layer);}
    layer.innerHTML=sparks;
   }
   driftFrame=requestAnimationFrame(drift);
  }
  const startDrift=()=>{if(reduced)return;setTimeout(()=>{driftOn=true;map.classList.add('is-drifting');},480);if(!driftFrame)driftFrame=requestAnimationFrame(drift);};
  const stopDrift=()=>{driftOn=false;map.classList.remove('is-drifting');svg.querySelector('.whale-sparks')?.remove();};
  function showTip(target,node){
   tip.innerHTML=tipFor(node);tip.hidden=false;
   const W=map.clientWidth,r=target.getBoundingClientRect(),m=map.getBoundingClientRect();
   const x=r.left-m.left+r.width/2,y=r.top-m.top;
   const tw=tip.offsetWidth,th=tip.offsetHeight;
   let left=x-tw/2,top=y-th-14;if(top<8){top=r.bottom-m.top+14;tip.classList.add('is-below');}else tip.classList.remove('is-below');
   left=Math.max(8,Math.min(W-tw-8,left));
   tip.style.left=left+'px';tip.style.top=top+'px';tip.style.transformOrigin=`${Math.round(x-left)}px ${tip.classList.contains('is-below')?'0':'100%'}`;
   requestAnimationFrame(()=>tip.classList.add('is-in'));
  }
  const hideTip=()=>{tip.classList.remove('is-in');tip.hidden=true;};
  let settling=false;
  async function layout(){
   const W=map.clientWidth,H=map.clientHeight,compact=W<700;
   const {node,children,crumbs}=resolve(pageState.path);
   const cx=W/2,cy=H/2,R=Math.min(cx-(compact?56:76),460),Ry=Math.min(cy-(compact?56:76),300);
   const rBig=compact?124:184,rNode=compact?68:88;
   let lines='';
   crumbsEl.hidden=!node;
   if(!node){
    place(centre,cx,cy,rBig);centre.classList.remove('is-aside');
    const vis=visibleRoots();rootEls.forEach(el=>{if(el.classList.contains('is-removed'))el.classList.add('is-hidden');});
    const orderIds=roots().map(n=>n.id);vis.sort((a,b)=>orderIds.indexOf(a.dataset.node)-orderIds.indexOf(b.dataset.node));
    const rings=ringPlan(vis.length,R,Ry,rNode,rBig,cx-(compact?56:76),cy-(compact?56:76));let k=0;
    rings.forEach((ring,ri)=>ring.angles.forEach((a,j)=>{
     const el=vis[k];if(!el)return;const i=k++;
     const x=cx+ring.rx*Math.cos(a),y=cy+ring.ry*Math.sin(a),bend=ri?0:(i%2?0.16:-0.14)+(i%3)*0.02;
     const via=(ring.via[j]??[]).map(([vx,vy])=>({x:cx+vx,y:cy+vy}));
     place(el,x,y,ring.size);el.classList.remove('is-focus','is-dim','is-hidden');el.classList.toggle('is-small',ring.size<72);el.dataset.ring=String(ri+1);
     base.set(el.dataset.node,{x,y,r:ring.size/2,bend,phase:i*0.9,speed:0.35+(i%4)*0.07,via});
     lines+=`<path d="${linkPath(cx,cy,x,y,bend,via)}" class="status-${el.dataset.status}${ri?' ring-outer':''}" data-link="${el.dataset.node}"></path>`;
    }));
    startDrift();
    if(squares.children.length&&!squares.dataset.leaving){squares.dataset.leaving='1';[...squares.children].forEach(el=>{el.style.transitionDelay='0ms';el.classList.remove('is-in');});setTimeout(()=>{if(!pageState.path.length){squares.innerHTML='';squares.dataset.sig='';}delete squares.dataset.leaving;},170);}
   }else{
    stopDrift();
    const ax=compact?46:72,ay=compact?46:72;place(centre,ax,ay,compact?60:80);centre.classList.add('is-aside');
    crumbsEl.innerHTML=`<button type="button" data-depth="0">鲸鲸</button>`+crumbs.map((c,i)=>`<span>›</span><button type="button" data-depth="${i+1}" ${i===crumbs.length-1?'aria-current="page"':''}>${esc(c.label)}</button>`).join('');
    crumbsEl.style.left=(ax+(compact?36:48))+'px';crumbsEl.style.top=(ay-12)+'px';
    const hasPanel=children.some(c=>c.kind==='panel');
    // with a panel on the right, the focused circle sits top-left and its other items stack below it
    const sideCount=children.filter(c=>c.kind!=='panel').length;
    // narrow screens: one column under the focused circle, the map scrolls; a panel also goes below
    const column=hasPanel||compact;
    const panelX=hasPanel&&!compact?Math.max(420,Math.round(W*(sideCount>2?0.52:0.38))):0;
    const fx=compact?cx:hasPanel?Math.round(panelX/2):cx,fy=column?(compact?96:160):cy;
    const vis=visibleRoots();rootEls.forEach(el=>{if(el.classList.contains('is-removed'))el.classList.add('is-hidden');});
    vis.forEach((el,i)=>{
     const a=-Math.PI/2+i*2*Math.PI/vis.length;
     if(el.dataset.node===pageState.path[0]&&pageState.path.length===1){place(el,fx,fy,compact?108:140);el.classList.add('is-focus');el.classList.remove('is-dim','is-hidden');lines+=line(ax,ay,fx,fy,'status-'+el.dataset.status);}
     else{place(el,cx+(R+26)*Math.cos(a),cy+(Ry+26)*Math.sin(a),compact?44:52);el.classList.add('is-dim');el.classList.remove('is-focus');el.classList.toggle('is-hidden',column||pageState.path.length>1);}
    });
    const sig=pageState.path.join('/')+'|'+children.map(c=>c.kind==='panel'?c.id+(pageState.panels[pageState.path.join('/')+'/'+c.id]?'#loaded':'#loading'):c.kind==='circle'?c.id+c.status+c.detail:c.id+c.status+c.body+c.foot).join('¦');
    if(squares.dataset.sig!==sig){
     const fresh=squares.dataset.path!==pageState.path.join('/');
     squares.dataset.sig=sig;squares.dataset.path=pageState.path.join('/');
     // a sub-level: the focused circle itself is drawn as a child element (roots only exist for level 0)
     const focusMarkup=pageState.path.length>1?nodeMarkup(node,'whale-sub is-focus',`data-focus="1"`):'';
     squares.innerHTML=focusMarkup+children.map(c=>{
      if(c.kind==='circle')return nodeMarkup(c,'whale-sub',`data-sub="${esc(c.id)}"`);
      if(c.kind==='panel')return `<section class="whale-panel" data-panel="${esc(c.id)}"><header><strong>${esc(c.title)}</strong></header><div class="whale-panel-body">${pageState.panels[pageState.path.join('/')+'/'+c.id]??'<div class="loading-state">正在读取…</div>'}</div></section>`;
      return `<section class="whale-square whale-size-${c.size}" data-status="${c.status}" data-square="${esc(c.id)}"><header>${dot(c.status)}<strong>${esc(c.title)}</strong><span class="whale-index">${String(children.filter(x=>x.kind==='square').indexOf(c)+1).padStart(2,'0')}</span></header><div class="whale-square-body">${c.body}</div>${c.foot?`<footer>${c.foot}</footer>`:''}</section>`;
     }).join('');
     const els=[...squares.children];
     if(fresh){els.forEach((el,i)=>{el.style.transitionDelay=(i*40)+'ms';});requestAnimationFrame(()=>requestAnimationFrame(()=>els.forEach(el=>el.classList.add('is-in'))));}
     else els.forEach(el=>{el.style.transitionDelay='0ms';el.classList.add('is-in');});
     const panelChild=children.find(c=>c.kind==='panel');
     if(panelChild&&pageState.panels[pageState.path.join('/')+'/'+panelChild.id]&&panelChild.after)requestAnimationFrame(()=>panelChild.after());
     bindInside(squares);
    }
    const focusEl=squares.querySelector('[data-focus]');
    if(focusEl){place(focusEl,fx,fy,compact?108:140);lines+=line(ax,ay,fx,fy,'status-'+focusEl.dataset.status);}
    const ring=[...squares.children].filter(el=>!el.matches('[data-focus],.whale-panel'));
    const panelEl=squares.querySelector('.whale-panel');
    if(panelEl&&!compact){const pw=W-panelX-24,ph=H-48;place(panelEl,panelX+pw/2,24+ph/2,pw,ph);lines+=line(fx,fy,panelX,fy,'to-square');}
    if(column){
     // one or two columns under the focused circle; on a wide screen the panel takes the right side
     const gap=14,y0=fy+(compact?54:70)+28,columns=ring.length>2&&!compact?2:1;
     const colW=compact?W-32:Math.min(300,Math.floor((panelX-40-gap*(columns-1))/columns));
     let rowY=y0,rowH=0;
     ring.forEach((el,i)=>{
      const isSub=el.classList.contains('whale-sub'),size=isSub?[compact?80:96,compact?80:96]:SIZES[el.className.match(/whale-size-(\w+)/)?.[1]??'s'];
      const w=Math.min(size[0],colW),h=compact?size[1]:Math.min(size[1],H-y0-16);
      const col=i%columns;
      if(col===0&&i>0){rowY+=rowH+gap;rowH=0;}
      rowH=Math.max(rowH,h);
      const x=columns===1?fx:fx+(col===0?-1:1)*(colW/2+gap/2);
      const y=compact?rowY:Math.min(rowY,H-16-h);
      place(el,x,y+h/2,w,h);el.style.transformOrigin='50% 0%';lines+=line(fx,fy,x,y+h/2,'status-'+(el.dataset.status??'ok')+(isSub?'':' to-square'),0.08);
     });
     if(panelEl&&compact){const py=rowY+rowH+gap,ph=Math.max(360,H-120);place(panelEl,cx,py+ph/2,W-24,ph);lines+=line(fx,fy,cx,py,'to-square',0.05);}
    }
    const count=column?0:ring.length;
    const sizeOf=el=>el.classList.contains('whale-sub')?[compact?80:96,compact?80:96]:SIZES[el.className.match(/whale-size-(\w+)/)?.[1]??'s'];
    const spread=hasPanel?Math.PI*1.3:count<=3?Math.PI*0.9:count<=5?Math.PI*1.3:count<=7?Math.PI*1.6:Math.PI*1.8;
    const start=hasPanel?Math.PI-spread/2:-spread/2;  // with a panel the ring sits on the left half, away from it
    const step=spread/Math.max(1,count-1);
    let span=hasPanel?Math.min(fx-20,260):230,spanY=hasPanel?Math.min(cy-20,300):190;
    if(!column&&!hasPanel){
     // grow the ring until no two neighbours overlap (checked per axis), as far as the window allows
     const pairs=[];for(let i=1;i<count;i++)pairs.push([i-1,i]);if(count>2&&spread>Math.PI*1.5)pairs.push([count-1,0]);
     const clear=(i,j)=>{const a0=start+i*step,a1=start+j*step,s0=sizeOf(ring[i]),s1=sizeOf(ring[j]);const dx=Math.abs(span*(Math.cos(a1)-Math.cos(a0))),dy=Math.abs(spanY*(Math.sin(a1)-Math.sin(a0)));return dx>=(s0[0]+s1[0])/2+16||dy>=(s0[1]+s1[1])/2+16;};
     for(let k=0;k<18&&!pairs.every(([i,j])=>clear(i,j));k++){
      if(span>=cx-40&&spanY>=cy-30)break;
      span=Math.min(cx-40,span*1.08);spanY=Math.min(cy-30,spanY*1.08);
     }
    }
    if(!column){
     const boxes=ring.map((el,i)=>{const a=start+i*step,size=sizeOf(el);return {el,a,sub:el.classList.contains('whale-sub'),w:Math.min(size[0],W-24),h:Math.min(size[1],H-24),x:fx+span*Math.cos(a),y:fy+spanY*Math.sin(a)};});
     const hubSize=(compact?108:140)+28;
     separate([...boxes,{x:fx,y:fy,w:hubSize,h:hubSize,fixed:true}],W,H,12);
     boxes.forEach(b=>{place(b.el,Math.round(b.x),Math.round(b.y),b.w,b.h);b.el.style.transformOrigin=`${Math.round(50-Math.cos(b.a)*45)}% ${Math.round(50-Math.sin(b.a)*45)}%`;lines+=line(fx,fy,Math.round(b.x),Math.round(b.y),'status-'+(b.el.dataset.status??'ok')+(b.sub?'':' to-square'));});
    }
   }
   squares.querySelectorAll('.whale-square').forEach(el=>{const body=el.querySelector('.whale-square-body');if(body)el.classList.toggle('is-overflow',body.scrollHeight>body.clientHeight+2);});
   const SH=compact&&node?Math.max(H,map.scrollHeight):H;svg.setAttribute('viewBox',`0 0 ${W} ${SH}`);svg.style.height=SH+'px';svg.innerHTML=lines;
   document.getElementById('whale-map-hint').hidden=!!node;
   const job=document.getElementById('whale-job');job.style.left=(cx-150)+'px';job.style.top=(cy+(compact?rBig/2+74:rBig/2+30))+'px';
  }
  async function loadPanelsThen(){
   const ticket=++pathLoads;
   try{await loadForPath();}catch{}
   if(ticket!==pathLoads)return;
   const {children}=resolve(pageState.path);
   const panelChild=children.find(c=>c.kind==='panel');
   if(panelChild){
    const key=pageState.path.join('/')+'/'+panelChild.id;
    if(!pageState.panels[key]){try{pageState.panels[key]=await panelChild.render();}catch(error){pageState.panels[key]=`<p class="subtle">${esc(error.message)}</p>`;}}
   }
   await layout();
  }
  function go(path){hideTip();pageState.path=path;squares.dataset.sig='';loadPanelsThen();}
  let pathLoads=0;
  function bindInside(scope){
   scope.querySelectorAll('.whale-sub[data-sub]').forEach(el=>{
    el.addEventListener('click',()=>{if(suppressClick)return;go([...pageState.path,el.dataset.sub]);});
    el.addEventListener('pointerdown',event=>{if(pageState.path.length===1&&pageState.path[0].startsWith('folder:'))startDrag(el,event,'sub');});
    el.addEventListener('mouseenter',()=>{const {children}=resolve(pageState.path);showTip(el,children.find(c=>c.id===el.dataset.sub));});el.addEventListener('mouseleave',hideTip);
   });
   scope.querySelector('[data-focus]')?.addEventListener('click',()=>go(pageState.path.slice(0,-1)));
   bindConfigForms(scope);
   if(scope.querySelector('#role-content'))legacy.bindRoleEditor();
  }
  // floating particles behind everything (CSS animates them; positions are random per visit)
  const stars=document.getElementById('whale-stars');
  if(stars&&!reduced){for(let i=0;i<26;i++){const s=document.createElement('span');s.style.left=(Math.random()*100).toFixed(1)+'%';s.style.top=(Math.random()*100).toFixed(1)+'%';s.style.animationDuration=(14+Math.random()*16).toFixed(1)+'s';s.style.animationDelay=(-Math.random()*20).toFixed(1)+'s';s.style.width=s.style.height=(2+Math.random()*3).toFixed(1)+'px';stars.appendChild(s);}}
  // theme wipe: the new theme spreads from a point like a wave (View Transitions), falling back to a plain switch
  // every press of the hub flips the theme: light ↔ dark, wiping out from the button
  const nextTheme=()=>document.documentElement.dataset.theme==='dark'?'light':'dark';
  function themeWipe(fromEl,next){
   const current=document.documentElement.dataset.theme==='dark'?'dark':'light';
   if(next===current)return;
   const r=fromEl.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
   const apply=()=>document.getElementById('theme-button')?.click();
   if(!document.startViewTransition||reduced){apply();return;}
   document.documentElement.style.setProperty('--vt-x',x+'px');document.documentElement.style.setProperty('--vt-y',y+'px');
   document.documentElement.classList.add('whale-vt');
   const transition=document.startViewTransition(apply);
   transition.finished.finally(()=>document.documentElement.classList.remove('whale-vt'));
  }
  function shockwave(){centre.classList.remove('is-ignite');void centre.offsetWidth;centre.classList.add('is-ignite');svg.classList.add('is-flash');setTimeout(()=>{centre.classList.remove('is-ignite');svg.classList.remove('is-flash');},1600);}
  // first paint: no transition into place; on a fresh visit everything blooms out of the hub
  map.classList.add('is-settling');
  const bloom=Date.now()-pageState.lastMount>2500&&!pageState.path.length;pageState.lastMount=Date.now();
  if(bloom){rootEls.forEach(el=>place(el,map.clientWidth/2,map.clientHeight/2,20));place(centre,map.clientWidth/2,map.clientHeight/2,40);}
  else{await layout();}
  void map.offsetWidth;map.classList.remove('is-settling');
  if(bloom)await layout();else await loadPanelsThen();
  const onResize=()=>{if(document.getElementById('whale-map'))layout();else window.removeEventListener('resize',onResize);};
  window.addEventListener('resize',onResize);
  // ----- first-run checks: what a fresh machine still needs before 一键启动 can work -----
  async function preflight(){
   const env=await api('/api/whale/env');pageState.env=env;
   if(env.ready)return true;
   openOnboarding(env);return false;
  }
  function checkMarkup(c){
   const fix=c.ok?'':c.fix?.input?`<div class="whale-key"><div class="row"><input type="password" id="whale-key-input" placeholder="sk-…" autocomplete="off" spellcheck="false" aria-label="DeepSeek API Key"><button type="button" class="button small primary" id="whale-key-save">保存并校验</button></div><ol><li>打开 <a href="${API_KEYS_URL}" target="_blank" rel="noopener noreferrer">DeepSeek 开放平台 → API keys</a>（没有账号先注册）</li><li>点「创建 API key」，随便起个名字</li><li>复制 sk- 开头的那串粘到上面，它只显示一次，丢了就再创建一个</li><li>账户没余额的话先去 <a href="${TOP_UP_URL}" target="_blank" rel="noopener noreferrer">充值</a>，不然模型调不动</li></ol><span class="subtle" id="whale-key-status">Key 只保存在这台电脑的 state 目录里，不会写进日志。</span></div>`
    :`<div class="button-row">${c.fix?.link?`<a class="button small" href="${esc(c.fix.link)}" target="_blank" rel="noopener noreferrer">${esc(c.fix.text??'打开')}</a>`:''}${c.fix?.hash?`<a class="button small" href="${esc(c.fix.hash)}" data-whale-onboard-go>${esc(c.fix.text??'去配置')}</a>`:''}${c.fix?.focus?`<button type="button" class="button small" data-whale-onboard-focus="${esc(c.fix.focus)}">${esc(c.fix.text??'去看看')}</button>`:''}${c.fix?.action?`<button type="button" class="button small" data-action="${esc(c.fix.action)}">${esc(c.fix.text??'执行')}</button>`:''}${c.fix?.whaleAction?`<button type="button" class="button small primary" data-whale-onboard-run="${esc(c.fix.whaleAction)}">${esc(c.fix.text??'执行')}</button>`:''}</div>`;
   return `<li class="whale-check ${c.ok?'ok':c.required?'bad':'warn'}">${dot(c.ok?'ok':c.required?'off':'warn')}<div><strong>${esc(c.label)}<span class="whale-check-tag">${c.required?'必须':'可选'}</span></strong><p>${esc(c.detail)}</p>${fix}</div></li>`;
  }
  function openOnboarding(env,{startAfter=true}={}){
   const required=env.checks.filter(c=>c.required&&!c.ok).length,optional=env.checks.filter(c=>!c.required&&!c.ok).length;
   const ordered=[...env.checks].sort((a,b)=>(a.ok?1:0)-(b.ok?1:0)||(b.required?1:0)-(a.required?1:0));
   modal(env.ready?'环境检查':'第一次启动前，先补齐这些',`<p class="modal-description">${env.ready?'必需项都齐了。':`还差 ${required} 项必需的${optional?`，另有 ${optional} 项可选`:''}。补好后点「重新检查」。`}</p><ul class="whale-checks">${ordered.map(checkMarkup).join('')}</ul><p class="subtle whale-env-parts">一键启动会一起带起：${Object.entries(env.components??{}).filter(([,on])=>on).map(([k])=>esc(env.componentLabels?.[k]??k)).join('、')||'只有微信、DSH 和基础服务'}。可在「设置 → 一键启动组件」里改，或右键组件圆圈。</p><div class="modal-actions"><button type="button" class="button" data-close>稍后再说</button><button type="button" class="button" id="whale-env-recheck">重新检查</button>${startAfter?`<button type="button" class="button primary" id="whale-env-start" ${env.ready?'':'disabled'}>开始启动</button>`:''}</div>`);
   const box=document.getElementById('modal-content');
   box.querySelector('#whale-env-recheck')?.addEventListener('click',async()=>{try{const next=await api('/api/whale/env');pageState.env=next;openOnboarding(next,{startAfter});}catch(error){toast(error.message);}});
   box.querySelector('#whale-env-start')?.addEventListener('click',()=>{closeModal();shockwave();themeWipe(centre,nextTheme());runAction('whale-start-all');});
   box.querySelectorAll('[data-whale-onboard-focus]').forEach(b=>b.addEventListener('click',()=>{closeModal();go([b.dataset.whaleOnboardFocus]);}));
   box.querySelectorAll('[data-whale-onboard-go]').forEach(a=>a.addEventListener('click',()=>closeModal()));
   box.querySelectorAll('[data-whale-onboard-run]').forEach(b=>b.addEventListener('click',()=>{closeModal();runAction(b.dataset.whaleOnboardRun);}));
   const input=box.querySelector('#whale-key-input'),save=box.querySelector('#whale-key-save'),status=box.querySelector('#whale-key-status');
   const submit=async()=>{const key=input.value.trim();if(!key){status.textContent='先粘贴 key。';return;}save.disabled=true;status.textContent='正在向 DeepSeek 校验…';
    try{const result=await api('/api/whale/secret',{deepseekKey:key});input.value='';status.textContent='已保存。'+(result.balances?.[0]?`当前余额 ${moneySign(result.balances[0].currency)}${result.balances[0].total}`:'');pageState.balance=result;paintBalance();const next=await api('/api/whale/env');pageState.env=next;openOnboarding(next,{startAfter});}
    catch(error){status.textContent=error.message;save.disabled=false;}};
   save?.addEventListener('click',submit);input?.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();submit();}});
   setTimeout(()=>input?.focus(),50);
  }
  // ----- the pet's balance card: DeepSeek balance every minute, a top-up link in its corner -----
  const moneySign=cur=>cur==='CNY'?'¥':cur==='USD'?'$':(cur||'')+' ';
  let shownBalance=null;
  function rollNumber(el,from,to,sign){const start=performance.now(),dur=from===null?0:650;const step=now=>{const k=dur?Math.min(1,(now-start)/dur):1,e=1-Math.pow(1-k,3);const v=from===null?to:from+(to-from)*e;el.textContent=sign+v.toFixed(2);if(k<1)requestAnimationFrame(step);};requestAnimationFrame(step);}
  function paintBalance(){
   const card=document.getElementById('whale-balance');if(!card)return;
   const b=pageState.balance;
   if(!b){card.hidden=true;return;}
   card.hidden=false;card.classList.toggle('is-error',!!b.error);
   if(!b.configured){card.innerHTML=`<div class="whale-balance-head">DeepSeek 余额<a class="whale-topup" href="${TOP_UP_URL}" target="_blank" rel="noopener noreferrer">充值 ↗</a></div><button type="button" class="whale-balance-cta" id="whale-balance-key">填上 API Key，这里实时显示余额</button>`;card.querySelector('#whale-balance-key').addEventListener('click',()=>api('/api/whale/env').then(env=>{pageState.env=env;openOnboarding(env,{startAfter:false});}).catch(error=>toast(error.message)));shownBalance=null;return;}
   const data=b.error?b.stale:b;const list=[...(data?.balances??[])].sort((x,y)=>((y.currency==='CNY')-(x.currency==='CNY'))||(Number(y.total)-Number(x.total)));const first=list[0];
   if(!first){card.innerHTML=`<div class="whale-balance-head">DeepSeek 余额<a class="whale-topup" href="${TOP_UP_URL}" target="_blank" rel="noopener noreferrer">充值 ↗</a></div><small>${esc(b.error??'没有余额信息')}</small>`;return;}
   const total=Number(first.total)||0,low=total<5,empty=!(data.available??true)||total<=0;
   const others=list.slice(1).map(x=>`${moneySign(x.currency)}${x.total}`).join(' · ');
   card.innerHTML=`<div class="whale-balance-head">DeepSeek 余额<a class="whale-topup" href="${TOP_UP_URL}" target="_blank" rel="noopener noreferrer" title="去 DeepSeek 开放平台充值">充值 ↗</a></div><strong class="whale-balance-num ${empty?'is-empty':low?'is-low':''}"></strong><small>赠金 ${moneySign(first.currency)}${esc(first.granted??'0')} · 充值 ${moneySign(first.currency)}${esc(first.topped??'0')}${others?' · '+esc(others):''} · ${b.error?'刷新失败，沿用上次':when(data.at)}</small>`;
   rollNumber(card.querySelector('.whale-balance-num'),shownBalance,total,moneySign(first.currency));shownBalance=total;
  }
  async function refreshBalance(force=false){try{pageState.balance=await api('/api/whale/balance'+(force?'?force=1':''));}catch(error){pageState.balance={configured:true,error:error.message,stale:pageState.balance?.stale??(pageState.balance?.balances?pageState.balance:null)};}paintBalance();}
  const pet=document.getElementById('whale-pet');
  pet?.addEventListener('click',()=>{pet.classList.remove('is-boing');void pet.offsetWidth;pet.classList.add('is-boing');const rua=pet.querySelector('.whale-pet-rua');if(rua){rua.hidden=false;rua.src=rua.src.split('#')[0]+'#'+Date.now();setTimeout(()=>{rua.hidden=true;},1200);}refreshBalance(true);
   if(tray?.classList.contains('is-open')&&!trayInUse())closeTray();else openTray();});
  const tray=document.getElementById('whale-tray');let trayTimer=0;
  function trayInUse(){const f=pageState.finder;return !!finder&&(document.activeElement===finder||finder.value.trim()!==''||(pop&&!pop.hidden)||f.busy||f.thinking||(tray&&tray.matches(':hover')));}
  function openTray(){
   if(!tray)return;tray.classList.add('is-open');clearInterval(trayTimer);let idle=0;
   trayTimer=setInterval(()=>{if(!document.getElementById('whale-map')){clearInterval(trayTimer);return;}if(trayInUse()){idle=0;return;}if(++idle>=6){tray.classList.remove('is-open');clearInterval(trayTimer);}},1000);
  }
  function closeTray(){tray?.classList.remove('is-open');clearInterval(trayTimer);}
  refreshBalance();
  const balanceTimer=setInterval(()=>{if(!document.getElementById('whale-map')){clearInterval(balanceTimer);return;}refreshBalance();},60000);
  // ----- chat mode of the search bar: ask DeepSeek to find components; it searches, scans, and proposes cards -----
  function candMarkup(c){
   const s=c.scan;const can=s&&s.is_plugin&&s.verdict!=='veto'&&!s.installed;
   const tag=s?`<span class="status-tag ${s.verdict==='clean'?'ok':s.verdict==='review'?'warn':'muted'}">${s.verdict==='clean'?'扫描通过':s.verdict==='review'?'需要人看':s.is_plugin?'不可安装':'不是插件'}</span>`:'';
   return `<div class="whale-cand" data-repo="${esc(c.repo)}"><strong>${esc(c.name||c.repo.split('/').pop())}${c.version?` <small>v${esc(c.version)}</small>`:''}${tag}<a href="https://github.com/${esc(c.repo)}" target="_blank" rel="noopener noreferrer">${esc(c.repo)}</a></strong><p>${esc(c.description||'（没有简介）')}${c.stars?` · ★ ${Number(c.stars)||0}`:''}${s?.installed?' · 已经装过了':''}</p><div class="button-row">${s?'':`<button type="button" class="button small" data-cand-scan="${esc(c.repo)}">扫描</button>`}${can?`<button type="button" class="button small primary" data-cand-install="${esc(c.repo)}" ${busy()?'disabled':''}>安装到 DSH</button>`:''}</div></div>`;
  }
  function chatMarkup(f){
   return `<div class="whale-chat">${f.chat.map(m=>`<div class="whale-chat-msg ${m.role}">${m.role==='assistant'?markdown(m.content):esc(m.content)}</div>`).join('')}${f.thinking?`<div class="whale-chat-msg assistant"><span class="whale-spin"></span> 鲸鲸在查…</div>`:''}${f.cands.length?`<div class="whale-cands">${[...f.cands].sort((a,b)=>(b.scan?1:0)-(a.scan?1:0)).map(candMarkup).join('')}</div>`:''}<div class="whale-chat-tools"><span>继续在下面输入追问 · Esc 清空</span><button type="button" class="button small" data-chat-clear>清空</button></div></div>`;
  }
  async function askWhale(text){
   const f=pageState.finder;f.chat.push({role:'user',content:text});f.thinking=true;f.scan=null;f.error='';renderFinder();
   try{
    const history=f.chat.slice(0,-1).slice(-10);
    const result=await api('/api/whale/ask',{message:text,history});
    f.chat.push({role:'assistant',content:result.reply||'（没有文字回复）'});
    for(const c of result.candidates??[]){const i=f.cands.findIndex(x=>x.repo===c.repo);if(i>=0)f.cands[i]={...f.cands[i],...c};else f.cands.push(c);}
   }catch(error){
    if(error.status===428){f.chat.push({role:'assistant',content:'还没有 DeepSeek API Key，填一下我就能帮你找插件、显示余额。'});f.needKey=true;}
    else f.chat.push({role:'assistant',content:'出错了：'+error.message});
   }
   f.thinking=false;renderFinder();
  }
  async function scanCandidate(repo){
   const f=pageState.finder,c=f.cands.find(x=>x.repo===repo);if(!c)return;
   c.scanning=true;renderFinder();
   try{c.scan=await api('/api/whale/plugin-scan',{url:'https://github.com/'+repo});c.name=c.scan.name;c.version=c.scan.version;c.description=c.scan.package_description||c.description;}
   catch(error){toast(error.message);}
   c.scanning=false;renderFinder();
  }
  function bindRoot(el){
   el.addEventListener('click',event=>{if(suppressClick)return;if(event.target.closest('.whale-x')){event.stopPropagation();removeRoot(el.dataset.node);return;}if(el.classList.contains('is-focus'))go([]);else go([el.dataset.node]);});
   el.addEventListener('pointerdown',event=>{if(!pageState.path.length&&!event.target.closest('.whale-x'))startDrag(el,event,'root');});
   el.addEventListener('mouseenter',()=>{if(!el.classList.contains('is-focus'))showTip(el,roots().find(n=>n.id===el.dataset.node));});
   el.addEventListener('mouseleave',hideTip);el.addEventListener('focus',()=>showTip(el,roots().find(n=>n.id===el.dataset.node)));el.addEventListener('blur',hideTip);
  }
  rootEls.forEach(bindRoot);
  // circles come and go with the overview (a plugin installed or uninstalled): add or drop their elements in place
  function syncRoots(list){
   const ids=new Set(list.map(n=>n.id));
   rootEls.filter(el=>!ids.has(el.dataset.node)).forEach(el=>{el.classList.add('is-gone');setTimeout(()=>el.remove(),450);});
   rootEls=rootEls.filter(el=>ids.has(el.dataset.node));
   list.forEach(n=>{
    if(rootEls.some(el=>el.dataset.node===n.id))return;
    const holder=document.createElement('div');holder.innerHTML=nodeMarkup(n,'whale-root is-new'+(pageState.hidden.includes(n.id)?' is-removed':''),`data-node="${n.id}"`);
    const el=holder.firstElementChild;squares.before(el);place(el,map.clientWidth/2,map.clientHeight/2,20);void el.offsetWidth;bindRoot(el);rootEls.push(el);
    setTimeout(()=>el.classList.remove('is-new'),1300);
   });
  }
  function removeRoot(id){
   hideTip();
   if(id.startsWith('plugin:')){const name=id.slice(7);confirmAction('卸载插件','从 DSH 的 profile 里移除 '+name+'，然后完整重开 DSH，大约一到两分钟，这期间群里没有回复。','卸载',()=>queuePlugin({op:'remove',name}));return;}
   const n=roots().find(n=>n.id===id);
   confirmAction('移出地图',(n?.label??id)+' 会从地图上收起，功能照常运行；点左下角的搜索栏随时可以放回。','移出',()=>setHidden([...pageState.hidden,id]));
  }
  async function setHidden(hidden){await saveMap({hidden:[...new Set(hidden)]});}
  // every change to the map (hide, rename, reorder, folders) goes through here: apply locally, then persist
  async function saveMap(patch){
   pageState.mapState={...pageState.mapState,...patch};pageState.hidden=pageState.mapState.hidden;
   const list=roots();syncRoots(list);
   rootEls.forEach(el=>{const n=list.find(n=>n.id===el.dataset.node);if(!n)return;el.classList.toggle('is-removed',pageState.hidden.includes(n.id));el.querySelector('strong').textContent=n.label;el.querySelector('span').textContent=n.detail;el.dataset.status=n.status;el.querySelector('.dot').className='dot '+dotClass(n.status);});
   squares.dataset.sig='';await layout();renderFinder();
   try{pageState.mapState=normalizeMap(await api('/api/whale/map',pageState.mapState));pageState.hidden=pageState.mapState.hidden;}catch(error){toast(error.message);}
  }
  function promptName(title,value,onOk){
   modal(title,`<div class="field"><label for="whale-name-input">名字</label><input id="whale-name-input" type="text" maxlength="24" value="${esc(value??'')}" autocomplete="off"></div><div class="modal-actions"><button type="button" class="button" data-close>取消</button><button type="button" class="button primary" id="whale-name-ok">确定</button></div>`);
   const box=document.getElementById('modal-content'),input=box.querySelector('#whale-name-input');
   const ok=()=>{const v=input.value.trim();if(!v){input.focus();return;}closeModal();onOk(v);};
   box.querySelector('#whale-name-ok').addEventListener('click',ok);input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();ok();}});
   setTimeout(()=>{input.focus();input.select();},50);
  }
  function renameNode(id,current){
   promptName('重命名',current,name=>{
    if(id.startsWith('folder:')){saveMap({folders:pageState.mapState.folders.map(f=>f.id===id?{...f,name}:f)});return;}
    const base=baseRoots().find(n=>n.id===id);const labels={...pageState.mapState.labels};
    if(base&&base.label===name)delete labels[id];else labels[id]=name;
    saveMap({labels});
   });
  }
  function newFolder(){promptName('新建文件夹','新文件夹',name=>{const id='folder:'+Date.now().toString(36);saveMap({folders:[...pageState.mapState.folders,{id,name,items:[]}],order:[...roots().map(n=>n.id),id]});});}
  function dissolveFolder(id){const f=pageState.mapState.folders.find(x=>x.id===id);saveMap({folders:pageState.mapState.folders.filter(x=>x.id!==id),order:[...roots().map(n=>n.id).filter(x=>x!==id),...(f?.items??[])]});}
  function moveToFolder(id,folderId){
   const folders=pageState.mapState.folders.map(f=>({...f,items:f.items.filter(x=>x!==id)}));
   if(folderId){const f=folders.find(x=>x.id===folderId);if(f)f.items.push(id);}
   let order=roots().map(n=>n.id).filter(x=>x!==id);if(!folderId)order=[...order,id];
   saveMap({folders,order});
  }
  // right-click: rename, fold away / uninstall, new folder, dissolve folder, take out of folder
  const menu=document.createElement('div');menu.className='whale-menu';menu.hidden=true;map.appendChild(menu);
  function showMenu(x,y,items){
   menu.innerHTML=items.map((it,i)=>`<button type="button" data-i="${i}" ${it.danger?'class="danger"':''}>${esc(it.label)}</button>`).join('');menu.hidden=false;
   const r=map.getBoundingClientRect();menu.style.left=Math.max(4,Math.min(x-r.left,map.clientWidth-210))+'px';menu.style.top=Math.max(4,Math.min(y-r.top,map.clientHeight-items.length*36-16))+'px';
   menu.onclick=e=>{const b=e.target.closest('button[data-i]');if(!b)return;menu.hidden=true;items[Number(b.dataset.i)].run();};
  }
  window.addEventListener('pointerdown',e=>{if(!menu.hidden&&!menu.contains(e.target))menu.hidden=true;},true);
  map.addEventListener('contextmenu',event=>{
   if(event.target.closest('#whale-finder,#whale-balance,.whale-square,.whale-panel,.whale-tip,input,textarea,.whale-menu'))return;
   event.preventDefault();hideTip();
   const rootEl=event.target.closest('.whale-root'),subEl=event.target.closest('.whale-sub');
   if(rootEl){
    const id=rootEl.dataset.node,n=roots().find(x=>x.id===id);const items=[{label:'重命名',run:()=>renameNode(id,n?.label)}];
    if(id.startsWith('folder:'))items.push({label:'解散文件夹',run:()=>dissolveFolder(id)});
    else if(id.startsWith('plugin:'))items.push({label:'卸载插件',danger:true,run:()=>removeRoot(id)});
    else{const ck={voice:'voice',moments:'moments',publish:'video'}[id];if(ck){const on=pageState.overview.components?.[ck]!==false;items.push({label:on?'一键启动时不启动':'加入一键启动',run:()=>toggleComponent(ck,!on)});}items.push({label:'移出地图',run:()=>removeRoot(id)});}
    showMenu(event.clientX,event.clientY,items);return;
   }
   if(subEl&&pageState.path.length===1&&pageState.path[0].startsWith('folder:')){
    const id=subEl.dataset.sub,n=resolve(pageState.path).children.find(c=>c.id===id);
    showMenu(event.clientX,event.clientY,[{label:'重命名',run:()=>renameNode(id,n?.label)},{label:'移出文件夹',run:()=>moveToFolder(id,null)}]);return;
   }
   if(!pageState.path.length&&!subEl)showMenu(event.clientX,event.clientY,[{label:'新建文件夹',run:()=>newFolder()}]);
  });
  // drag a circle: onto a sibling to reorder, onto a folder to file it, out of a folder onto the hub
  let drag=null,suppressClick=false;
  function startDrag(el,event,kind){
   if(event.button!==0)return;
   const [tx,ty]=(el.style.translate||'0px 0px').split(' ').map(v=>parseFloat(v)||0);
   drag={el,kind,x0:event.clientX,y0:event.clientY,tx,ty,moving:false,target:null,overHub:false};
  }
  function onDragMove(event){
   if(!drag)return;
   const dx=event.clientX-drag.x0,dy=event.clientY-drag.y0;
   if(!drag.moving){if(Math.hypot(dx,dy)<7)return;drag.moving=true;drag.el.classList.add('is-dragging');hideTip();stopDrift();map.classList.add('is-rearranging');}
   drag.el.style.translate=`${Math.round(drag.tx+dx)}px ${Math.round(drag.ty+dy)}px`;
   const sel=drag.kind==='root'?'.whale-root:not(.is-removed):not(.is-hidden)':'.whale-sub';
   let best=null,bestD=Infinity;
   for(const other of map.querySelectorAll(sel)){if(other===drag.el)continue;const r=other.getBoundingClientRect();const d=Math.hypot(event.clientX-(r.left+r.width/2),event.clientY-(r.top+r.height/2));if(d<Math.max(r.width/2+8,44)&&d<bestD){best=other;bestD=d;}}
   const hubR=centre.getBoundingClientRect();
   const overHub=drag.kind==='sub'&&Math.hypot(event.clientX-(hubR.left+hubR.width/2),event.clientY-(hubR.top+hubR.height/2))<hubR.width/2+10;
   if(drag.target&&drag.target!==best)drag.target.classList.remove('is-drop-target','is-drop-folder');
   centre.classList.toggle('is-drop-target',overHub);
   drag.target=best;drag.overHub=overHub;
   if(best){best.classList.add('is-drop-target');best.classList.toggle('is-drop-folder',(best.dataset.node||'').startsWith('folder:'));}
  }
  function onDragEnd(event){
   if(!drag)return;const d=drag;drag=null;
   if(!d.moving)return;
   suppressClick=true;setTimeout(()=>{suppressClick=false;},0);
   d.el.classList.remove('is-dragging');map.classList.remove('is-rearranging');d.target?.classList.remove('is-drop-target','is-drop-folder');centre.classList.remove('is-drop-target');
   const id=d.kind==='root'?d.el.dataset.node:d.el.dataset.sub;
   if(d.kind==='root'){
    if(!d.target){layout();return;}
    const tid=d.target.dataset.node;
    if(tid.startsWith('folder:')&&!id.startsWith('folder:')){moveToFolder(id,tid);return;}
    const ids=roots().map(n=>n.id).filter(x=>x!==id);const at=ids.indexOf(tid);
    // released on the clockwise side of the target → after it, otherwise before it
    const r=d.target.getBoundingClientRect(),mr=map.getBoundingClientRect(),cxm=mr.left+map.clientWidth/2,cym=mr.top+map.clientHeight/2;
    const aT=Math.atan2(r.top+r.height/2-cym,r.left+r.width/2-cxm),aP=Math.atan2(event.clientY-cym,event.clientX-cxm);
    let diff=aP-aT;while(diff>Math.PI)diff-=2*Math.PI;while(diff<-Math.PI)diff+=2*Math.PI;
    ids.splice(at<0?ids.length:diff>0?at+1:at,0,id);saveMap({order:ids});return;
   }
   const folderId=pageState.path[0];
   if(d.overHub){moveToFolder(id,null);return;}
   if(!d.target){layout();return;}
   const tid=d.target.dataset.sub;
   saveMap({folders:pageState.mapState.folders.map(f=>{if(f.id!==folderId)return f;const items=f.items.filter(x=>x!==id);const at=items.indexOf(tid);items.splice(at<0?items.length:at,0,id);return {...f,items};})});
  }
  window.addEventListener('pointermove',onDragMove);window.addEventListener('pointerup',onDragEnd);window.addEventListener('pointercancel',onDragEnd);
  // the search bar: filters circles while typing; a GitHub link is scanned (read-only) and can then be installed
  const finder=document.getElementById('whale-find'),pop=document.getElementById('whale-finder-pop');
  const isRepoUrl=v=>/github\.com\/[\w.-]+\/[\w.-]+/i.test(v);
  function renderFinder(){
   if(!finder||!pop)return;
   const q=finder.value.trim(),f=pageState.finder,list=roots();
   rootEls.forEach(el=>{const n=list.find(x=>x.id===el.dataset.node);const hit=!q||isRepoUrl(q)||!!(n&&(n.label+' '+n.detail+' '+n.id).toLowerCase().includes(q.toLowerCase()));el.classList.toggle('is-faded',!hit);});
   const hiddenRoots=list.filter(n=>pageState.hidden.includes(n.id));
   let html='';
   if(f.chat.length)html=chatMarkup(f)+(f.needKey?`<p class="whale-finder-line"><button type="button" class="button small primary" data-chat-key>填 API Key</button></p>`:'');
   else if(f.busy)html=`<p class="whale-finder-line"><span class="whale-spin"></span>正在读 ${esc(f.repo)} 的代码（只读，不下载）…</p>`;
   else if(f.scan){
    const s=f.scan,findings=Object.entries(s.findings??{}),can=s.is_plugin&&s.verdict!=='veto'&&!s.installed;
    html=`<div class="whale-scan"><strong>${esc(s.name)}${s.version?`<small>v${esc(s.version)}</small>`:''}<span class="status-tag ${s.verdict==='clean'?'ok':s.verdict==='review'?'warn':'muted'}">${s.verdict==='clean'?'扫描通过':s.verdict==='review'?'需要人看':'不可安装'}</span></strong><p>${esc(s.package_description||s.description||'（没有简介）')}</p><p class="whale-finder-meta">★ ${Number(s.stars)||0} · 更新 ${esc(s.pushed||'?')} · ${esc(s.license||'无')} · 读了 ${Number(s.files_read)||0} 个文件</p>${findings.length?`<ul>${findings.map(([k,v])=>`<li>${esc(k.replace(/^\w+:/,''))} <small>${esc(v.join(' '))}</small></li>`).join('')}</ul>`:''}${!s.is_plugin?'<p class="whale-finder-warn">这不是 DSH 插件（package.json 没有 dsh 字段），不能自动安装。</p>':s.installed?'<p class="whale-finder-warn">已经装过了。</p>':s.only_other?'<p class="whale-finder-warn">看起来是给别的机器人写的，装上未必有用。</p>':''}<div class="button-row"><button class="button small primary" data-finder-install ${can&&!busy()?'':'disabled'}>安装到 DSH</button><button class="button small" data-finder-clear>取消</button></div></div>`;
   }
   else if(f.error)html=`<p class="whale-finder-line whale-finder-warn">${esc(f.error)} <button class="button small" data-finder-clear>好</button></p>`;
   else if(isRepoUrl(q))html=`<p class="whale-finder-line">回车，或点 <button class="button small" data-finder-scan>先扫描这个仓库</button>（只读代码，不下载不运行）</p>`;
   else if(q&&!rootEls.some(el=>!el.classList.contains('is-faded')&&!el.classList.contains('is-removed')))html=`<p class="whale-finder-line">没有叫这个的组件。回车问问 DeepSeek，让它去找能做「${esc(q.slice(0,30))}」的插件。</p>`;
   else if(!q&&hiddenRoots.length)html=`<p class="whale-finder-line">已移出地图：${hiddenRoots.map(n=>`<button type="button" class="whale-chip" data-finder-restore="${esc(n.id)}">${esc(n.label)} ↺</button>`).join('')}</p>`;
   pop.innerHTML=html;
   pop.hidden=!html||(!q&&!f.scan&&!f.busy&&!f.error&&!f.chat.length&&document.activeElement!==finder&&!pop.contains(document.activeElement));
   if(!pop.hidden)openTray();
  }
  async function scanRepo(){
   const url=finder.value.trim(),m=/github\.com\/([\w.-]+\/[\w.-]+)/i.exec(url);
   pageState.finder={...blankFinder(),query:url,busy:true,repo:m?m[1]:url};renderFinder();
   try{pageState.finder.scan=await api('/api/whale/plugin-scan',{url});}catch(error){pageState.finder.error=error.message;}
   pageState.finder.busy=false;renderFinder();
  }
  async function queuePlugin(body){
   try{await api('/api/whale/plugin-queue',body);}catch(error){toast(error.message);return;}
   pageState.finder=blankFinder();if(finder)finder.value='';renderFinder();
   runAction('whale-plugin-apply');
  }
  mapApi={removeRoot,queuePlugin,openOnboarding,refreshBalance,setHidden};
  document.getElementById('whale-feedback')?.addEventListener('click',openFeedback);
  bindChat();
  if(finder){
   finder.addEventListener('focus',()=>{const seed=finder.value;finder.value='';finder.blur();openChat(seed);});
   finder.addEventListener('pointerdown',event=>{event.preventDefault();const seed=finder.value;finder.value='';openChat(seed);});
   pop.addEventListener('click',event=>{
    const b=event.target.closest('button');if(!b)return;
    if(b.dataset.finderRestore){setHidden(pageState.hidden.filter(id=>id!==b.dataset.finderRestore));return;}
    if(b.hasAttribute('data-finder-scan')){scanRepo();return;}
    if(b.hasAttribute('data-finder-clear')||b.hasAttribute('data-chat-clear')){pageState.finder=blankFinder();finder.value='';renderFinder();return;}
    if(b.hasAttribute('data-chat-key')){api('/api/whale/env').then(env=>{pageState.env=env;openOnboarding(env,{startAfter:false});}).catch(error=>toast(error.message));return;}
    if(b.dataset.candScan){scanCandidate(b.dataset.candScan);return;}
    if(b.dataset.candInstall){const c=pageState.finder.cands.find(x=>x.repo===b.dataset.candInstall);const s=c?.scan;if(!s)return;confirmAction('安装插件',`把 ${s.name} 加进 DSH 的 profile（pnpm add github:${s.repo}），然后完整重开 DSH，大约一到两分钟，这期间群里没有回复。${s.verdict==='review'?' 扫描发现了需要人看的地方，确认你已经看过。':''}`,'安装',()=>queuePlugin({op:'add',...s,title:s.name.split('/').pop()}));return;}
    if(b.hasAttribute('data-finder-install')){const s=pageState.finder.scan;if(!s)return;confirmAction('安装插件',`把 ${s.name} 加进 DSH 的 profile（pnpm add github:${s.repo}），然后完整重开 DSH，大约一到两分钟，这期间群里没有回复。${s.verdict==='review'?' 扫描发现了需要人看的地方，确认你已经看过。':''}`,'安装',()=>queuePlugin({op:'add',...s,title:s.name.split('/').pop()}));}
   });
  }
  centre.addEventListener('mouseenter',()=>{if(!pageState.path.length)showTip(centre,'centre');});centre.addEventListener('mouseleave',hideTip);
  crumbsEl.addEventListener('click',event=>{const b=event.target.closest('button[data-depth]');if(b)go(pageState.path.slice(0,Number(b.dataset.depth)));});
  map.addEventListener('click',event=>{if(suppressClick)return;if(event.target===map||event.target===svg||event.target.classList.contains('whale-glow')||event.target.classList.contains('whale-stars')){if(pageState.path.length)go(pageState.path.slice(0,-1));}});
  map.querySelector('.whale-theme')?.addEventListener('click',event=>{event.preventDefault();event.stopImmediatePropagation();themeWipe(event.currentTarget,document.documentElement.dataset.theme==='dark'?'light':'dark');},true);
  const onKey=event=>{if(!document.getElementById('whale-map')){window.removeEventListener('keydown',onKey);return;}if(event.key==='F5'){event.preventDefault();location.reload();return;}if(event.key==='/'&&!event.target.matches('input,textarea,select')&&!document.getElementById('modal').open){event.preventDefault();openTray();finder?.focus();return;}if(event.key==='Escape'&&pageState.path.length&&!document.getElementById('modal').open&&!event.target.matches('input,textarea,select'))go(pageState.path.slice(0,-1));};
  window.addEventListener('keydown',onKey);
  centre.addEventListener('click',()=>{
   if(pageState.path.length){go([]);return;}
   const mode=centre.dataset.hubMode;
   if(mode==='on')return confirmAction('全部关闭','停止服务并关闭 DSH、语音程序和机器人的微信。群里会收不到回复，直到再次一键启动。你自己的微信不受影响。','全部关闭',()=>{themeWipe(centre,nextTheme());runAction('whale-stop-all');});
   if(mode==='busy')return confirmAction('中断启动','一键启动还在进行中（等微信登录或 DSH 就绪）。中断会停止服务并关掉机器人的微信，之后可以再点一次重新启动。','中断',()=>{themeWipe(centre,nextTheme());runAction('whale-stop-all');});
if(mode!=='busy')preflight().then(ok=>{if(ok){shockwave();themeWipe(centre,nextTheme());runAction('whale-start-all');}}).catch(error=>toast(error.message));
  });
  function paintJobLine(){
   const job=document.getElementById('whale-job');if(!job)return;
   const j=state.job;document.body.classList.toggle('whale-show-job',j?.state==='failed');
   if(!j||j.state!=='running'||pageState.path.length){job.hidden=true;return;}
   const lastLine=(j.output||'').trim().split('\n').filter(Boolean).at(-1)??'';
   job.hidden=false;job.textContent=(actions[j.action]?.[0]??'操作')+' · '+(lastLine.replace(/^==> /,'')||'正在开始…').slice(0,90);
  }
  const jobTimer=setInterval(()=>{if(!document.getElementById('whale-map')){clearInterval(jobTimer);return;}paintJobLine();},1000);
  clearInterval(mapTimer);
  mapTimer=setInterval(async()=>{
   if(!document.getElementById('whale-map')){clearInterval(mapTimer);return;}
   if(document.activeElement&&document.activeElement.closest('#whale-squares'))return;  // never rebuild while someone is typing in a square
   try{pageState.overview=await api('/api/whale/overview');}catch{return;}
   const centreNow=centreState(pageState.overview);
   if(centre.dataset.hubMode==='busy'&&centreNow.mode==='on')shockwave();
   centre.dataset.hubMode=map.dataset.mode=centreNow.mode;centre.disabled=false;   // 忙碌时也要能点（用于中断）
   centre.querySelector('strong').textContent=centreNow.title;centre.querySelector('.whale-centre-face span').textContent=centreNow.sub;
   const bubble=document.getElementById('whale-bubble');if(bubble)bubble.textContent=mascotLine(centreNow);
   if(drag)return;  // never rebuild under a circle the owner is dragging
   if(document.activeElement!==finder&&pageState.overview.map){pageState.mapState=normalizeMap(pageState.overview.map);pageState.hidden=pageState.mapState.hidden;}
   const list=roots();
   syncRoots(list);
   rootEls.forEach(el=>{const n=list.find(n=>n.id===el.dataset.node);if(!n)return;el.dataset.status=n.status;el.querySelector('.dot').className='dot '+dotClass(n.status);el.querySelector('strong').textContent=n.label;el.querySelector('span').textContent=n.detail;el.classList.toggle('is-removed',pageState.hidden.includes(n.id));});
   layout();
  },6000);
 }

 // ---------- whale-*.json forms (same as before: fields come from the server's schema) ----------
 function configCard(config){
  const control=f=>{
   const id='whale-'+config.name+'-'+f.path.replace(/[^a-z0-9]+/gi,'-');
   if(f.type==='bool')return `<div class="switch-row"><div><label for="${id}">${esc(f.label)}</label>${f.help?`<p>${esc(f.help)}</p>`:''}</div><label class="switch-control"><input type="checkbox" role="switch" id="${id}" data-whale-config="${config.name}" data-whale-path="${esc(f.path)}" ${f.value?'checked':''} aria-label="${esc(f.label)}"><span class="switch-track"></span></label></div>`;
   if(f.type.startsWith('choice:'))return `<div class="field"><label for="${id}">${esc(f.label)}</label><select id="${id}" data-whale-config="${config.name}" data-whale-path="${esc(f.path)}">${f.type.slice(7).split(',').map(o=>`<option value="${esc(o)}" ${o===f.value?'selected':''}>${esc(o)}</option>`).join('')}</select>${f.help?`<p class="field-help">${esc(f.help)}</p>`:''}</div>`;
   return `<div class="field"><label for="${id}">${esc(f.label)}</label><input id="${id}" type="${f.type==='int'?'number':'text'}" ${f.type==='int'?`min="${f.min}" max="${f.max}" step="1"`:f.type==='time'?'placeholder="HH:MM"':'placeholder=""'} value="${esc(f.value)}" data-whale-config="${config.name}" data-whale-path="${esc(f.path)}">${f.help?`<p class="field-help">${esc(f.help)}</p>`:''}</div>`;
  };
  const switches=config.fields.filter(f=>f.type==='bool'),inputs=config.fields.filter(f=>f.type!=='bool');
  return `<form class="whale-config" data-whale-form="${config.name}" data-revision="${esc(config.revision)}">${switches.map(control).join('')}${inputs.length?`<div class="form-grid">${inputs.map(control).join('')}</div>`:''}<div class="whale-config-actions"><span class="subtle" data-whale-status>保存后立即生效</span><button class="button small" type="submit" disabled>保存</button></div></form>`;
 }
 function bindConfigForms(scope){
  scope.querySelectorAll('.whale-config').forEach(form=>{
   const name=form.dataset.whaleForm,submit=form.querySelector('[type=submit]'),status=form.querySelector('[data-whale-status]');
   const changed=()=>{const values={};for(const input of form.querySelectorAll('[data-whale-path]')){const fieldDef=pageState.configs[name].fields.find(f=>f.path===input.dataset.whalePath);const value=input.type==='checkbox'?input.checked:input.value;if(String(value)!==String(fieldDef.value))values[input.dataset.whalePath]=value;}pageState.configDirty.set(name,values);submit.disabled=!Object.keys(values).length;status.textContent=Object.keys(values).length?'有未保存的修改':'保存后立即生效';};
   form.addEventListener('input',changed);form.addEventListener('change',changed);
   form.addEventListener('submit',async event=>{
    event.preventDefault();submit.disabled=true;status.textContent='正在保存…';
    try{const result=await api('/api/whale/config',{name,revision:form.dataset.revision,values:pageState.configDirty.get(name)??{}});pageState.configs[name]=result;form.dataset.revision=result.revision;pageState.configDirty.delete(name);status.textContent='已保存';toast(result.title+'设置已保存。');}
    catch(error){status.textContent=error.message;submit.disabled=false;if(error.status===409){delete pageState.configs[name];await renderPage();}}
   });
  });
 }
 function markdown(text){
  const inline=s=>esc(s).replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,(m,label,href)=>`<a href="${href}" target="_blank" rel="noreferrer">${label}</a>`).replace(/`([^`]+)`/g,'<code>$1</code>').replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>');
  const out=[];let list=false;
  for(const line of text.split('\n')){
   const item=/^\s*[-*]\s+(.*)$/.exec(line);
   if(item){if(!list){out.push('<ul>');list=true;}out.push(`<li>${inline(item[1])}</li>`);continue;}
   if(list){out.push('</ul>');list=false;}
   const heading=/^(#{1,4})\s+(.*)$/.exec(line);
   if(heading){out.push(`<h${heading[1].length+1}>${inline(heading[2])}</h${heading[1].length+1}>`);continue;}
   if(line.trim())out.push(`<p>${inline(line)}</p>`);
  }
  if(list)out.push('</ul>');
  return `<div class="whale-markdown">${out.join('')}</div>`;
 }
 const rememberPrompt=()=>{const area=document.getElementById('whale-video-prompt');if(area)pageState.video.prompt=area.value;const pub=document.getElementById('whale-video-publish');if(pub)pageState.video.publish=pub.checked;};
 async function videoAction(button){
  rememberPrompt();
  if(button.hasAttribute('data-whale-pick-images')){const result=await api('/api/browse',{kind:'images'});const picked=String(result.path||'').split('\n').map(s=>s.trim()).filter(Boolean);pageState.video.images=[...new Set([...pageState.video.images,...picked])].slice(0,6);await renderPage();return;}
  if(button.hasAttribute('data-whale-images-clear')){pageState.video.images=[];await renderPage();return;}
  if(button.dataset.whaleImageRemove!==undefined){pageState.video.images.splice(Number(button.dataset.whaleImageRemove),1);await renderPage();return;}
  if(button.hasAttribute('data-whale-video-key-save')){const input=document.getElementById('whale-volc-key'),status=document.getElementById('whale-volc-status');const key=input.value.trim();if(!key){status.textContent='先粘贴 Key。';return;}status.textContent='正在保存…';await api('/api/whale/secret',{volcengineKey:key});input.value='';status.textContent='已保存。';pageState.overview=await api('/api/whale/overview');await renderPage();return;}
  const dry=button.hasAttribute('data-whale-video-dry');
  const prompt=pageState.video.prompt.trim();if(prompt.length<4){toast('先写清楚这条视频要讲什么。');return;}
  if(dry){await api('/api/whale/video-queue',{prompt,images:pageState.video.images,publish:false,dry:true});runAction('whale-video-dry');return;}
  confirmAction(pageState.video.publish?'生成并发布视频':'生成视频','会调用 DeepSeek 写文案、鲸鲸配音、火山引擎生成 '+(pageState.video.images.length||2)+' 段画面（按量付费），'+(pageState.video.publish?'合成后直接上传到 B 站小号。':'合成后只保存文件，不上传。')+'整个过程大约 5–15 分钟。',pageState.video.publish?'生成并发布':'只生成',async()=>{try{await api('/api/whale/video-queue',{prompt,images:pageState.video.images,publish:pageState.video.publish});runAction('whale-video-make');}catch(error){toast(error.message);}});
 }
 async function toggleComponent(key,on){
  try{const cfg=await api('/api/whale/config?name=components');await api('/api/whale/config',{name:'components',revision:cfg.revision,values:{[key]:on}});delete pageState.configs.components;pageState.overview=await api('/api/whale/overview');await renderPage();toast(on?'已加入一键启动':'一键启动时不再启动它（DSH 里跑着的部分下次重开 DSH 后停）');}
  catch(error){toast(error.message);}
 }
 // ---------- 反馈问题或建议：a small mail composer that sends to the support mailbox through the console ----------
 const FEEDBACK_TO='support@ideahubs.org',FEEDBACK_DRAFT='whale-feedback-draft';
 const fbState={files:[]};
 const fbDraft=()=>{try{return JSON.parse(localStorage.getItem(FEEDBACK_DRAFT)||'{}');}catch{return {};}};
 const fbSaveDraft=()=>{const subject=document.getElementById('fb-subject'),body=document.getElementById('fb-body'),reply=document.getElementById('fb-reply');if(!subject||!body)return;try{localStorage.setItem(FEEDBACK_DRAFT,JSON.stringify({subject:subject.value,html:body.innerHTML,replyTo:reply?.value??''}));}catch{}};
 const fbHuman=n=>n>=1048576?(n/1048576).toFixed(1)+' MB':n>=1024?Math.round(n/1024)+' KB':n+' B';
 const fbReadFile=file=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result));r.onerror=()=>reject(new Error('读不了这个文件'));r.readAsDataURL(file);});
 function openFeedback(){
  const d=fbDraft();fbState.files=[];
  modal('反馈问题或建议',`<div class="whale-compose">
   <div class="fb-row"><label>收件人</label><span class="fb-chip">${FEEDBACK_TO}</span></div>
   <div class="fb-row"><label for="fb-reply">你的邮箱</label><input id="fb-reply" type="email" maxlength="120" placeholder="选填，方便我们回复你" value="${esc(d.replyTo??'')}" autocomplete="email"></div>
   <div class="fb-row"><label for="fb-subject">主题</label><input id="fb-subject" type="text" maxlength="120" placeholder="一句话说明问题或建议" value="${esc(d.subject??'')}"></div>
   <div class="fb-toolbar" role="toolbar" aria-label="格式">
    <button type="button" data-fb-cmd="bold" title="加粗 (Ctrl+B)"><b>B</b></button><button type="button" data-fb-cmd="italic" title="斜体 (Ctrl+I)"><i>I</i></button><button type="button" data-fb-cmd="underline" title="下划线 (Ctrl+U)"><u>U</u></button><button type="button" data-fb-cmd="strikeThrough" title="删除线"><s>S</s></button>
    <i class="fb-sep"></i><button type="button" data-fb-cmd="insertUnorderedList" title="项目符号">•≡</button><button type="button" data-fb-cmd="insertOrderedList" title="编号">1≡</button><button type="button" data-fb-cmd="formatBlock:blockquote" title="引用">❝</button><button type="button" data-fb-cmd="formatBlock:pre" title="代码块">&lt;/&gt;</button>
    <i class="fb-sep"></i><button type="button" data-fb-link title="插入链接">🔗</button><button type="button" data-fb-image title="插入图片（也可以直接粘贴或拖进来）">🖼</button><button type="button" data-fb-attach title="添加附件（图片、日志、zip，每个 ≤4MB）">📎</button>
    <i class="fb-sep"></i><button type="button" data-fb-cmd="removeFormat" title="清除格式">Tx</button>
   </div>
   <div class="fb-body" id="fb-body" contenteditable="true" spellcheck="true" data-placeholder="描述一下遇到的问题或你的建议。截图可以直接 Ctrl+V 粘贴进来。">${d.html??''}</div>
   <ul class="fb-files" id="fb-files" hidden></ul>
   <label class="whale-check-line"><input type="checkbox" id="fb-diag" checked> 附带诊断信息：客户端版本、系统、环境检查结果和组件开关（不含任何密钥、账号和聊天内容）</label>
   <input type="file" id="fb-file" multiple hidden accept="image/*,.txt,.log,.md,.json,.pdf,.zip">
   <input type="file" id="fb-image" multiple hidden accept="image/*">
   <input type="text" id="fb-website" tabindex="-1" autocomplete="off" aria-hidden="true" class="fb-honey">
   <div class="modal-actions fb-actions"><span class="subtle" id="fb-status"></span><button type="button" class="button" id="fb-discard">丢弃</button><button type="button" class="button primary" id="fb-send">发送</button></div>
  </div>`,{className:'whale-compose-modal',beforeClose:()=>{fbSaveDraft();return true;}});
  const box=document.getElementById('modal-content'),body=box.querySelector('#fb-body'),status=box.querySelector('#fb-status'),list=box.querySelector('#fb-files');
  const say=(msg,bad=false)=>{status.textContent=msg;status.classList.toggle('is-bad',bad);};
  body.addEventListener('input',fbSaveDraft);box.querySelector('#fb-subject').addEventListener('input',fbSaveDraft);box.querySelector('#fb-reply').addEventListener('input',fbSaveDraft);
  box.querySelectorAll('[data-fb-cmd]').forEach(b=>b.addEventListener('mousedown',e=>{e.preventDefault();const [cmd,arg]=b.dataset.fbCmd.split(':');body.focus();document.execCommand(cmd,false,arg??null);fbSaveDraft();}));
  box.querySelector('[data-fb-link]').addEventListener('mousedown',e=>{e.preventDefault();body.focus();const url=prompt('链接地址','https://');if(url&&/^https?:\/\//.test(url))document.execCommand('createLink',false,url);});
  const insertImages=async files=>{for(const file of files){if(!file.type.startsWith('image/'))continue;if(file.size>4*1024*1024){say(`图片「${file.name}」超过 4MB，没有插入。`,true);continue;}const src=await fbReadFile(file);body.focus();document.execCommand('insertHTML',false,`<img src="${src}" alt="${esc(file.name)}" data-fb-name="${esc(file.name)}"><br>`);}fbSaveDraft();};
  const addFiles=async files=>{for(const file of files){if(fbState.files.length>=5){say('最多 5 个附件。',true);break;}if(file.size>4*1024*1024){say(`附件「${file.name}」超过 4MB。`,true);continue;}const data=await fbReadFile(file);fbState.files.push({filename:file.name,contentType:file.type||'application/octet-stream',size:file.size,content:data.split(',')[1]??''});}renderFiles();};
  const renderFiles=()=>{list.hidden=!fbState.files.length;list.innerHTML=fbState.files.map((f,i)=>`<li><span>📎 ${esc(f.filename)} <small>${fbHuman(f.size)}</small></span><button type="button" class="whale-chip" data-fb-remove="${i}">去掉</button></li>`).join('');};
  list.addEventListener('click',e=>{const b=e.target.closest('[data-fb-remove]');if(!b)return;fbState.files.splice(Number(b.dataset.fbRemove),1);renderFiles();});
  box.querySelector('[data-fb-image]').addEventListener('click',()=>box.querySelector('#fb-image').click());
  box.querySelector('[data-fb-attach]').addEventListener('click',()=>box.querySelector('#fb-file').click());
  box.querySelector('#fb-image').addEventListener('change',e=>{insertImages([...e.target.files]);e.target.value='';});
  box.querySelector('#fb-file').addEventListener('change',e=>{addFiles([...e.target.files]);e.target.value='';});
  body.addEventListener('paste',e=>{const files=[...(e.clipboardData?.files??[])].filter(f=>f.type.startsWith('image/'));if(files.length){e.preventDefault();insertImages(files);return;}const text=e.clipboardData?.getData('text/plain');if(text){e.preventDefault();document.execCommand('insertText',false,text);}});
  body.addEventListener('drop',e=>{const files=[...(e.dataTransfer?.files??[])];if(!files.length)return;e.preventDefault();insertImages(files.filter(f=>f.type.startsWith('image/')));addFiles(files.filter(f=>!f.type.startsWith('image/')));});
  body.addEventListener('dragover',e=>e.preventDefault());
  box.querySelector('#fb-discard').addEventListener('click',()=>{try{localStorage.removeItem(FEEDBACK_DRAFT);}catch{}fbState.files=[];closeModal({force:true});});
  box.querySelector('#fb-send').addEventListener('click',()=>sendFeedback(box).catch(error=>say(error.message,true)));
  setTimeout(()=>(box.querySelector('#fb-subject').value?body:box.querySelector('#fb-subject')).focus(),60);
 }
 async function sendFeedback(box){
  const subject=box.querySelector('#fb-subject').value.trim(),replyTo=box.querySelector('#fb-reply').value.trim(),body=box.querySelector('#fb-body'),send=box.querySelector('#fb-send'),status=box.querySelector('#fb-status');
  const say=(msg,bad=false)=>{status.innerHTML=msg;status.classList.toggle('is-bad',bad);};
  if(box.querySelector('#fb-website').value)return;
  if(!subject){say('先写一个主题。',true);box.querySelector('#fb-subject').focus();return;}
  if(replyTo&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyTo)){say('邮箱格式不对。',true);return;}
  const clone=body.cloneNode(true);const attachments=[...fbState.files.map(f=>({filename:f.filename,contentType:f.contentType,content:f.content}))];
  let n=0;for(const img of clone.querySelectorAll('img')){const src=img.getAttribute('src')||'';const m=/^data:(image\/[\w.+-]+);base64,(.+)$/s.exec(src);if(!m){img.remove();continue;}if(attachments.length>=5){img.replaceWith(document.createTextNode('[图片太多，已省略]'));continue;}n++;const ext=m[1].split('/')[1].replace('jpeg','jpg');const name=(img.dataset.fbName||`截图-${n}.${ext}`).replace(/[\\/:*?"<>|]/g,'_');const id=`inline-${n}`;attachments.push({filename:name,contentType:m[1],content:m[2],contentId:id});img.setAttribute('src','cid:'+id);img.removeAttribute('data-fb-name');img.style.maxWidth='100%';}
  const html=clone.innerHTML.trim(),text=body.innerText.trim();
  if(!text&&!n){say('写点内容再发。',true);body.focus();return;}
  const total=attachments.reduce((s,a)=>s+Math.floor(a.content.length*3/4),0);if(total>8*1024*1024){say(`附件和图片合计 ${fbHuman(total)}，超过 8MB，去掉一些再发。`,true);return;}
  send.disabled=true;say(attachments.length?`正在发送（${attachments.length} 个附件，${fbHuman(total)}）…`:'正在发送…');
  try{
   const result=await api('/api/whale/feedback',{subject,replyTo,text,html,attachments,diagnostics:box.querySelector('#fb-diag').checked});
   try{localStorage.removeItem(FEEDBACK_DRAFT);}catch{}fbState.files=[];
   closeModal({force:true});toast(`已发到 ${result.to}，谢谢反馈！`+(replyTo?'有回复会发到你的邮箱。':''));
  }catch(error){
   send.disabled=false;
   const mailto=`mailto:${FEEDBACK_TO}?subject=${encodeURIComponent('[鲸鲸启动！ 反馈] '+subject)}&body=${encodeURIComponent(text.slice(0,1500))}`;
   say(`${esc(error.message)} <a href="${mailto}">用系统邮件发送 ↗</a>`,true);
  }
 }
 // ---------- 对话模式: the bar grows to the centre, the backdrop blurs white, the pet floats above; every message runs in the DSH session ----------
 const CHAT_STORE='whale-chat';
 const chatState=()=>{if(!pageState.chat){let saved={};try{saved=JSON.parse(localStorage.getItem(CHAT_STORE)||'{}');}catch{}pageState.chat={open:false,messages:Array.isArray(saved.messages)?saved.messages.slice(-60):[],turn:saved.turn??null,task:saved.task??null,health:null,poll:0,stage:'',tools:[]};}return pageState.chat;};
 const chatSave=()=>{const c=chatState();try{localStorage.setItem(CHAT_STORE,JSON.stringify({messages:c.messages.slice(-60),turn:c.turn,task:c.task}));}catch{}};
 const chatEl=id=>document.getElementById(id);
 const traceMarkup=(trace,{live=false}={})=>(trace||[]).map(it=>it.kind==='tool'?`<div class="wc-tr wc-tr-tool ${it.done?(it.ok===false?'is-bad':'is-ok'):'is-run'}"><span class="wc-tr-ico">${it.done?(it.ok===false?'✕':'✓'):'<span class="whale-spin"></span>'}</span><code>${esc(it.name)}</code>${it.args?`<span class="wc-tr-args">${esc(it.args)}</span>`:''}${it.out?`<div class="wc-tr-out">${esc(it.out)}</div>`:''}</div>`
  :it.kind==='reasoning'?`<div class="wc-tr wc-tr-think"><span class="wc-tr-ico">◌</span><div class="wc-tr-text">${esc(it.text)}</div></div>`
  :`<div class="wc-tr wc-tr-say"><span class="wc-tr-ico">…</span><div class="wc-tr-text">${esc(it.text)}</div></div>`).join('')+(live?'':'');
 function openChat(seed=''){
  const c=chatState();c.open=true;
  const overlay=chatEl('whale-chatmode');if(!overlay)return;overlay.hidden=false;document.body.classList.add('whale-chat-open');
  requestAnimationFrame(()=>overlay.classList.add('is-in'));
  const input=chatEl('wc-input');if(seed&&input&&!input.value)input.value=seed;
  renderChat();refreshChatHealth();setTimeout(()=>input?.focus(),80);
  if(c.turn&&!c.poll)pollChat();
 }
 function closeChat(){
  const c=chatState();c.open=false;const overlay=chatEl('whale-chatmode');if(!overlay)return;
  overlay.classList.remove('is-in');document.body.classList.remove('whale-chat-open');setTimeout(()=>{if(!c.open)overlay.hidden=true;},220);
 }
 async function refreshChatHealth(){const c=chatState();try{c.health=await api('/api/whale/chat-health');}catch(error){c.health={ready:false,reason:error.message,tasks:[]};}renderChat();}
 function renderChat(){
  const c=chatState();if(!c.open)return;
  const notice=chatEl('wc-notice'),log=chatEl('wc-log'),tags=chatEl('wc-tags'),pill=chatEl('wc-pill'),input=chatEl('wc-input'),status=chatEl('wc-status'),send=chatEl('wc-send');
  const h=c.health;
  if(h&&!h.ready){notice.hidden=false;notice.innerHTML=`<p>${esc(h.reason||'DSH 还没就绪')}</p><div class="button-row">${h.dshUp?'':'<button type="button" class="button small primary" data-wc-start>一键启动</button>'}<button type="button" class="button small" data-wc-recheck>重新检查</button></div>`;}
  else if(h){const hiddenRoots=roots().filter(n=>pageState.hidden.includes(n.id));notice.hidden=!hiddenRoots.length;notice.innerHTML=hiddenRoots.length?`<p class="subtle">已移出地图：${hiddenRoots.map(n=>`<button type="button" class="whale-chip" data-finder-restore="${esc(n.id)}">${esc(n.label)} ↺</button>`).join('')}</p>`:'';}
  else{notice.hidden=false;notice.innerHTML='<p class="subtle">正在确认 DSH…</p>';}
  const kindLabel=t=>(h?.tasks??[]).find(x=>x.id===t)?.label??'';
  const wasBottom=log.scrollHeight-log.scrollTop-log.clientHeight<40;
  log.innerHTML=c.messages.map(m=>`<div class="wc-msg ${m.role}">${m.task?`<span class="wc-msg-tag">${esc(kindLabel(m.task)||m.task)}</span>`:''}${m.role==='assistant'?markdown(m.content):esc(m.content)}${m.error?`<div class="wc-msg-err">${esc(m.error)}</div>`:''}${m.trace?.length?`<details class="wc-trace"><summary>过程 · ${m.trace.filter(t=>t.kind==='tool').length} 次工具调用 · ${m.seconds?m.seconds+' 秒':''}</summary>${traceMarkup(m.trace)}</details>`:''}</div>`).join('')
   +(c.turn?`<div class="wc-msg assistant is-thinking"><div class="wc-think-head"><span class="whale-spin"></span>${esc(c.stage||'正在思考')}<span class="wc-think-time">${Math.round((Date.now()-(c.startedAt||Date.now()))/1000)} 秒</span><button type="button" class="whale-chip" data-wc-cancel>停止</button></div>${c.trace?.length?`<div class="wc-trace-live">${traceMarkup(c.trace,{live:true})}</div>`:''}</div>`:'')
   +(!c.messages.length&&!c.turn?`<div class="wc-empty">这里的每句话都发给 DSH 里的「鲸鲸启动！ 控制台」会话，回复原样回到这里。<br>选一个标签再说话，它会按客户端说明文档去安装组件、排查问题或改设置。</div>`:'');
  if(wasBottom||c.turn)log.scrollTop=log.scrollHeight;
  tags.innerHTML=(h?.tasks??[]).map(t=>`<button type="button" class="wc-tag ${c.task===t.id?'is-on':''}" data-wc-task="${esc(t.id)}" title="${esc(t.hint)}">${esc(t.label)}</button>`).join('');
  const active=(h?.tasks??[]).find(t=>t.id===c.task);
  pill.hidden=!active;pill.textContent=active?active.label+' ×':'';
  input.placeholder=active?active.hint:'输入链接添加组件，或直接提问';
  send.disabled=!!c.turn||!(h?.ready);
  status.textContent=c.turn?'DSH 正在处理，可以关掉这个窗口，结果会留在这里。':h?.sessionId?'已连接 DSH 会话 · Esc 或点空白处退出':'';
 }
 async function sendChat(){
  const c=chatState(),input=chatEl('wc-input');const text=input.value.trim();if(!text||c.turn)return;
  if(!c.health?.ready){await refreshChatHealth();if(!c.health?.ready)return;}
  c.messages.push({role:'user',content:text,task:c.task,at:Date.now()});input.value='';autosize(input);
  try{const turn=await api('/api/whale/chat',{message:text,task:c.task});c.turn=turn.id;c.stage=turn.stage||'正在思考';c.tools=[];c.trace=[];c.startedAt=turn.startedAt||Date.now();chatSave();renderChat();pollChat();}
  catch(error){c.messages.push({role:'assistant',content:'',error:error.message,at:Date.now()});chatSave();renderChat();}
 }
 async function pollChat(){
  const c=chatState();if(!c.turn||c.poll)return;
  c.poll=setInterval(async()=>{
   if(!c.turn){clearInterval(c.poll);c.poll=0;return;}
   let t;try{t=await api('/api/whale/chat-turn?id='+encodeURIComponent(c.turn));}catch(error){if(error.status===404){c.messages.push({role:'assistant',content:'',error:'这一轮的结果没有保留下来（DSH 可能重开过）。',at:Date.now()});c.turn=null;chatSave();renderChat();}return;}
   c.stage=t.stage||'';c.tools=t.tools||[];c.trace=t.trace||[];c.startedAt=t.startedAt||c.startedAt;
   if(t.done){c.messages.push({role:'assistant',content:t.text||'',error:t.error?(t.error==='cancelled'?'已停止。':t.error==='agent_timeout'?'等了太久，DSH 没有回复完。':`DSH 这一轮没有完成（${t.error}${t.detail?'：'+t.detail:''}）。`):'',trace:(t.trace||[]).filter(x=>x.kind!=='text').slice(-40),seconds:t.finishedAt&&t.startedAt?Math.round((t.finishedAt-t.startedAt)/1000):null,at:Date.now()});c.turn=null;c.stage='';c.tools=[];c.trace=[];chatSave();clearInterval(c.poll);c.poll=0;}
   renderChat();
  },1000);
 }
 function autosize(el){el.style.height='auto';el.style.height=Math.min(180,el.scrollHeight)+'px';}
 function bindChat(){
  const overlay=chatEl('whale-chatmode');if(!overlay||overlay.dataset.bound)return;overlay.dataset.bound='1';
  chatEl('wc-backdrop').addEventListener('click',closeChat);
  chatEl('wc-send').addEventListener('click',sendChat);
  const input=chatEl('wc-input');
  input.addEventListener('input',()=>autosize(input));
  input.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();sendChat();}if(event.key==='Escape'){closeChat();}});
  overlay.addEventListener('click',event=>{
   const b=event.target.closest('button');if(!b)return;
   const c=chatState();
   if(b.dataset.wcTask){c.task=c.task===b.dataset.wcTask?null:b.dataset.wcTask;chatSave();renderChat();input.focus();return;}
   if(b.id==='wc-pill'){c.task=null;chatSave();renderChat();input.focus();return;}
   if(b.hasAttribute('data-wc-cancel')){api('/api/whale/chat-cancel',{}).catch(error=>toast(error.message));return;}
   if(b.hasAttribute('data-wc-recheck')){refreshChatHealth();return;}
   if(b.hasAttribute('data-wc-start')){closeChat();document.getElementById('whale-centre')?.click();return;}
   if(b.dataset.finderRestore){mapApi.setHidden?.(pageState.hidden.filter(id=>id!==b.dataset.finderRestore)).then(renderChat);return;}
  });
  window.addEventListener('keydown',event=>{if(event.key==='Escape'&&chatState().open)closeChat();});
  if(chatState().turn)pollChat();
 }
 async function openLog(file){
  const log=await api('/api/whale/log?file='+encodeURIComponent(file));
  modal(log.label+' · '+file,`<pre class="log-view whale-log">${esc(log.content.trim()||'这份日志还是空的。')}</pre><div class="modal-actions"><button class="button" data-close>关闭</button></div>`);
 }

 // ---------- page lifecycle ----------
 function frame(){document.body.classList.add('whale-shell','whale-only');}
 async function page(){
  frame();
  if(state.whaleFocus){pageState.path=state.whaleFocus;state.whaleFocus=null;}
  await load();
  return mapPage(pageState.overview);
 }
 function mount(){
  clearInterval(mapTimer);
  mountMap();
  const root=document.getElementById('page-body');
  root.addEventListener('click',event=>{
   const removal=event.target.closest('[data-whale-plugin-remove]');if(removal){mapApi.removeRoot?.('plugin:'+removal.dataset.whalePluginRemove);return;}
   const videoBtn=event.target.closest('[data-whale-pick-images],[data-whale-images-clear],[data-whale-image-remove],[data-whale-video-make],[data-whale-video-dry],[data-whale-video-key-save]');
   if(videoBtn){videoAction(videoBtn).catch(error=>toast(error.message));return;}
   const button=event.target.closest('[data-whale-action],[data-whale-log]');if(!button)return;
   if(button.dataset.whaleLog)return openLog(button.dataset.whaleLog).catch(error=>toast(error.message));
   const id=button.dataset.whaleAction;
   if(id==='whale-stop-all')return confirmAction('全部关闭','停止服务并关闭 DSH、语音程序和机器人的微信。群里会收不到回复，直到再次一键启动。你自己的微信不受影响。','全部关闭',()=>runAction(id));
   if(id==='whale-dsh-restart')return confirmAction('重启 DSH','会停止服务、完整重开 DSH 再启动，大约一到两分钟，这期间群里没有回复。','重启',()=>runAction(id));
   runAction(id);
  });
 }
 return {actions,page,mount,frame};
}
