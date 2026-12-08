const fs=require('fs');
const path=require('path');
const vm=require('vm');
const root=path.resolve(__dirname,'..');
const shadowrocket=fs.readFileSync(path.join(root,'Shadowrocket_Routing.conf'),'utf8');
const clashSource=fs.readFileSync(path.join(root,'Clash_Verge_Rev_Script.js'),'utf8');
const assert=(condition,message)=>{if(!condition)throw new Error(message);};
function section(text,name) {
  const escaped=name.replace(/[.*+?^$()|[\]\\]/g,'\\$&');
  const match=text.match(new RegExp('(?:^|\\r?\\n)\\['+escaped+'\\][ \\t]*\\r?\\n([\\s\\S]*?)(?=\\r?\\n\\[[^\\]]+\\]|$)'));
  assert(match,'missing ['+name+'] section');
  return match[1];
}
function activeLines(text){return text.split(/\r?\n/).map(x=>x.trim()).filter(x=>x&&!x.startsWith('#'));}

const shadowGroups=new Map(),shadowFilters=new Map();
for(const line of activeLines(section(shadowrocket,'Proxy Group'))){
  const eq=line.indexOf('='),name=line.slice(0,eq).trim(),parts=line.slice(eq+1).split(',').map(x=>x.trim());
  shadowGroups.set(name,parts.slice(1).filter(x=>!x.startsWith('policy-regex-filter=')&&!x.startsWith('select=')));
  const filter=parts.find(x=>x.startsWith('policy-regex-filter='));
  if(filter)shadowFilters.set(name,filter.slice('policy-regex-filter='.length));
}

const context={console:{log(){},warn(){},error(){}}};
vm.createContext(context);vm.runInContext(clashSource,context);
const clash=context.main({proxies:[
{name:'Hong Kong | HK-01',type:'ss',server:'127.0.0.1',port:1,cipher:'aes-128-gcm',password:'test-only'},
{name:'Taiwan | TW-01',type:'ss',server:'127.0.0.1',port:2,cipher:'aes-128-gcm',password:'test-only'},
{name:'Singapore | SG-01',type:'ss',server:'127.0.0.1',port:3,cipher:'aes-128-gcm',password:'test-only'},
{name:'Japan | JP-01',type:'ss',server:'127.0.0.1',port:4,cipher:'aes-128-gcm',password:'test-only'},
{name:'United States | US-01',type:'ss',server:'127.0.0.1',port:5,cipher:'aes-128-gcm',password:'test-only'}
]});
const clashGroups=new Map(clash['proxy-groups'].map(g=>[g.name,g]));

const expectedOrder=['🚀 默认代理','👆 手动选择','🤖 AI','🍎 Apple','🔎 Google','💻 开发工具','🪟 Microsoft','📱 社交媒体','▶️ YouTube','🎬 Netflix','📺 Apple TV','✈️ Telegram','🔞 NSFW','🐟 漏网之鱼','🇭🇰 香港','🏝️ 台湾','🇸🇬 新加坡','🇯🇵 日本','🇺🇸 美国'];
assert(JSON.stringify([...shadowGroups.keys()])===JSON.stringify(expectedOrder),'Shadowrocket display order drift');
assert(JSON.stringify([...clashGroups.keys()])===JSON.stringify(expectedOrder),'Clash display order drift');
assert(!shadowGroups.has('🛑 广告拦截')&&!clashGroups.has('🛑 广告拦截'),'legacy Advertising group must be absent in both clients');
assert(!shadowGroups.has('🧩 自定义')&&!clashGroups.has('🧩 自定义'),'removed Custom group must be absent in both clients');
assert(!clash['rule-providers'].Advertising&&!clash['rule-providers'].Advertising_Domain,'Clash Advertising providers must be absent');

const parityGroups=['🚀 默认代理','🤖 AI','🍎 Apple','🔎 Google','💻 开发工具','🪟 Microsoft','📱 社交媒体','▶️ YouTube','🎬 Netflix','📺 Apple TV','✈️ Telegram','🔞 NSFW','🐟 漏网之鱼'];
for(const name of parityGroups){
  assert(shadowGroups.has(name),'Shadowrocket missing parity group: '+name);
  assert(clashGroups.has(name),'Clash missing parity group: '+name);
  assert(JSON.stringify(shadowGroups.get(name))===JSON.stringify(clashGroups.get(name).proxies||[]),'proxy group drift between clients: '+name);
}

assert(!clash['rule-providers'].Custom,'removed Clash Custom rule-provider must be absent');
assert(clash['rule-providers'].AppleTV,'Clash AppleTV rule-provider missing');
assert(clash['rule-providers'].AppleTV.behavior==='classical','Clash AppleTV provider behavior drift');
assert(clash['rule-providers'].AppleTV.format==='yaml','Clash AppleTV provider format drift');
assert(clash['rule-providers'].AppleTV.url.endsWith('/Clash/AppleTV/AppleTV.yaml'),'Clash AppleTV provider source drift');
assert(clash['rule-providers'].AppleTV.path==='./rule_providers/AppleTV.yaml','Clash AppleTV provider path drift');
assert(clash['rule-providers'].Netflix,'Clash Netflix rule-provider missing');
assert(clash['rule-providers'].Netflix.behavior==='classical','Clash Netflix provider behavior drift');
assert(clash['rule-providers'].Netflix.format==='yaml','Clash Netflix provider format drift');
assert(clash['rule-providers'].Netflix.url.endsWith('/Clash/Netflix/Netflix_Classical.yaml'),'Clash Netflix provider source drift');
assert(clash['rule-providers'].Netflix.path==='./rule_providers/Netflix_Classical.yaml','Clash Netflix provider path drift');
assert(clash['rule-providers'].Adult,'Clash Adult rule-provider missing');
assert(clash['rule-providers'].Adult.url.endsWith('/Adult.list'),'Clash Adult provider URL drift');
assert(clash['rule-providers'].Adult.path==='./rule_providers/Adult.list','Clash Adult provider path drift');
assert(!clash['rule-providers'].Global,'old Clash Global rule-provider must be absent');
assert(clash['rule-providers'].Apple_Domain.format==='yaml','Clash Apple domain provider format drift');
assert(clash['rule-providers'].Apple_Domain.url.endsWith('/Clash/Apple/Apple_Domain.yaml'),'Clash Apple domain provider source drift');
assert(clash['rule-providers'].Apple_Domain.path==='./rule_providers/Apple_Domain.yaml','Clash Apple domain provider path drift');
assert(clash['rule-providers'].China_Domain.format==='yaml','Clash China domain provider format drift');
assert(clash['rule-providers'].China_Domain.url.endsWith('/Clash/China/China_Domain.yaml'),'Clash China domain provider source drift');
assert(clash['rule-providers'].China_Domain.path==='./rule_providers/China_Domain.yaml','Clash China domain provider path drift');

const nodeGroups=['👆 手动选择','🇭🇰 香港','🏝️ 台湾','🇸🇬 新加坡','🇯🇵 日本','🇺🇸 美国'];
const provider=context.main({'proxy-providers':{WestData:{type:'http',url:'https://example.invalid/sub'}}});
const providerGroups=new Map(provider['proxy-groups'].map(g=>[g.name,g]));
for(const name of nodeGroups){
  assert(shadowFilters.has(name),'Shadowrocket missing node filter: '+name);
  assert(providerGroups.has(name),'Clash missing node group: '+name);
  assert(shadowFilters.get(name)===providerGroups.get(name).filter,'node filter drift between clients: '+name);
}

const shadowRules=activeLines(section(shadowrocket,'Rule'));
assert(!shadowRules.some(r=>/Advertising|广告拦截/.test(r))&&!clash.rules.some(r=>/Advertising|广告拦截/.test(r)),'Advertising must be absent in both routing rule lists');
assert(shadowRules.includes('GEOIP,CN,DIRECT'),'Shadowrocket GEOIP direct rule missing');
assert(clash.rules.includes('GEOIP,CN,DIRECT'),'Clash GEOIP direct rule missing');
assert(!clash.rules.includes('GEOIP,CN,DIRECT,no-resolve'),'Clash GEOIP must not use no-resolve for parity');
const rulePolicy = rule => {
  const parts = rule.split(',');
  return parts[parts.length - 1] === 'no-resolve' ? parts[parts.length - 2] : parts[parts.length - 1];
};
const isAiRule = rule => rulePolicy(rule) === '🤖 AI';
const shadowAi=shadowRules.filter(r=>r.startsWith('DOMAIN')&&isAiRule(r));
const clashAi=clash.rules.filter(r=>r.startsWith('DOMAIN')&&isAiRule(r));
assert(JSON.stringify(shadowAi)===JSON.stringify(clashAi),'AI manual rules drift between clients');
assert(!shadowrocket.includes('/OpenAI_Voice.list'),'Shadowrocket removed OpenAI_Voice.list reference must be absent');
assert(!clashSource.includes('/OpenAI_Voice.list'),'Clash removed OpenAI_Voice.list reference must be absent');
assert(!clash['rule-providers'].OpenAI_Voice,'Clash removed OpenAI_Voice rule-provider must be absent');
assert(!clash.rules.some(r=>r.startsWith('RULE-SET,OpenAI_Voice,')),'Clash removed OpenAI_Voice rule must be absent');

for(const rule of ['DOMAIN-SUFFIX,deepseek.com,DIRECT','DOMAIN-SUFFIX,bytedance.com,DIRECT','DOMAIN-SUFFIX,bytedance.net,DIRECT']){
  assert(shadowRules.includes(rule),'Shadowrocket missing direct rule: '+rule);
  assert(clash.rules.includes(rule),'Clash missing direct rule: '+rule);
}

const shadowAdult='RULE-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/Adult.list,🔞 NSFW';
const clashAdult='RULE-SET,Adult,🔞 NSFW,no-resolve';
assert(shadowRules.includes(shadowAdult),'Shadowrocket Adult rule missing');
assert(clash.rules.includes(clashAdult),'Clash Adult rule missing');
assert(!shadowrocket.includes('/Custom.list'),'Shadowrocket removed Custom.list reference must be absent');
assert(!clashSource.includes('/Custom.list'),'Clash removed Custom.list reference must be absent');
assert(!clash.rules.some(r=>r.startsWith('RULE-SET,Custom,')),'Clash removed Custom rule must be absent');
assert(!shadowrocket.includes('/Global.list'),'Shadowrocket old Global.list reference must be absent');
assert(!clashSource.includes('/Global.list'),'Clash old Global.list reference must be absent');

const bmShadow='https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Shadowrocket';
const expectedShadowNonAi=[
  `RULE-SET,${bmShadow}/Lan/Lan.list,DIRECT`,
  'DOMAIN-SUFFIX,deepseek.com,DIRECT',
  'DOMAIN-SUFFIX,canva.cn,DIRECT',
  'DOMAIN-SUFFIX,canva-apps.cn,DIRECT',
  'DOMAIN-SUFFIX,canva-code.cn,DIRECT',
  'DOMAIN-SUFFIX,my.canvasite.cn,DIRECT',
  `RULE-SET,${bmShadow}/AppleTV/AppleTV.list,📺 Apple TV`,
  `RULE-SET,${bmShadow}/Apple/Apple.list,🍎 Apple`,
  `DOMAIN-SET,${bmShadow}/Apple/Apple_Domain.list,🍎 Apple`,
  `RULE-SET,${bmShadow}/Microsoft/Microsoft.list,🪟 Microsoft`,
  `RULE-SET,${bmShadow}/GitHub/GitHub.list,💻 开发工具`,
  'DOMAIN-SUFFIX,docker.io,💻 开发工具',
  'DOMAIN-SUFFIX,docker.com,💻 开发工具',
  'DOMAIN-SUFFIX,dhi.io,💻 开发工具',
  'DOMAIN-SUFFIX,stackoverflow.com,💻 开发工具',
  'DOMAIN-SUFFIX,sstatic.net,💻 开发工具',
  'DOMAIN-SUFFIX,gitlab.com,💻 开发工具',
  'DOMAIN-SUFFIX,gitlab-static.net,💻 开发工具',
  'DOMAIN-SUFFIX,pypi.org,💻 开发工具',
  'DOMAIN-SUFFIX,pythonhosted.org,💻 开发工具',
  'DOMAIN-SUFFIX,wikipedia.org,💻 开发工具',
  'DOMAIN-SUFFIX,wikimedia.org,💻 开发工具',
  'DOMAIN-SUFFIX,hero-sms.com,💻 开发工具',
  'DOMAIN-SUFFIX,greasyfork.org,💻 开发工具',
  `RULE-SET,${bmShadow}/Telegram/Telegram.list,✈️ Telegram`,
  'DOMAIN-SUFFIX,bytedance.com,DIRECT',
  'DOMAIN-SUFFIX,bytedance.net,DIRECT',
  `RULE-SET,${bmShadow}/Twitter/Twitter.list,📱 社交媒体`,
  `RULE-SET,${bmShadow}/Instagram/Instagram.list,📱 社交媒体`,
  `RULE-SET,${bmShadow}/TikTok/TikTok.list,📱 社交媒体`,
  `RULE-SET,${bmShadow}/YouTube/YouTube.list,▶️ YouTube`,
  `RULE-SET,${bmShadow}/Netflix/Netflix.list,🎬 Netflix`,
  `RULE-SET,${bmShadow}/Google/Google.list,🔎 Google`,
  shadowAdult,
  `RULE-SET,${bmShadow}/China/China.list,DIRECT`,
  `DOMAIN-SET,${bmShadow}/China/China_Domain.list,DIRECT`,
  'GEOIP,CN,DIRECT',
  'DOMAIN-WILDCARD,*,🐟 漏网之鱼',
  'IP-CIDR,0.0.0.0/0,🐟 漏网之鱼,no-resolve',
  'IP-CIDR,::/0,🐟 漏网之鱼,no-resolve'
];
const expectedClashNonAi=[
  'RULE-SET,Lan,DIRECT,no-resolve',
  'DOMAIN-SUFFIX,deepseek.com,DIRECT',
  'DOMAIN-SUFFIX,canva.cn,DIRECT',
  'DOMAIN-SUFFIX,canva-apps.cn,DIRECT',
  'DOMAIN-SUFFIX,canva-code.cn,DIRECT',
  'DOMAIN-SUFFIX,my.canvasite.cn,DIRECT',
  'RULE-SET,AppleTV,📺 Apple TV,no-resolve',
  'RULE-SET,Apple,🍎 Apple,no-resolve',
  'RULE-SET,Apple_Domain,🍎 Apple',
  'RULE-SET,Microsoft,🪟 Microsoft,no-resolve',
  'RULE-SET,GitHub,💻 开发工具,no-resolve',
  'DOMAIN-SUFFIX,docker.io,💻 开发工具',
  'DOMAIN-SUFFIX,docker.com,💻 开发工具',
  'DOMAIN-SUFFIX,dhi.io,💻 开发工具',
  'DOMAIN-SUFFIX,stackoverflow.com,💻 开发工具',
  'DOMAIN-SUFFIX,sstatic.net,💻 开发工具',
  'DOMAIN-SUFFIX,gitlab.com,💻 开发工具',
  'DOMAIN-SUFFIX,gitlab-static.net,💻 开发工具',
  'DOMAIN-SUFFIX,pypi.org,💻 开发工具',
  'DOMAIN-SUFFIX,pythonhosted.org,💻 开发工具',
  'DOMAIN-SUFFIX,wikipedia.org,💻 开发工具',
  'DOMAIN-SUFFIX,wikimedia.org,💻 开发工具',
  'DOMAIN-SUFFIX,hero-sms.com,💻 开发工具',
  'DOMAIN-SUFFIX,greasyfork.org,💻 开发工具',
  'RULE-SET,Telegram,✈️ Telegram,no-resolve',
  'DOMAIN-SUFFIX,bytedance.com,DIRECT',
  'DOMAIN-SUFFIX,bytedance.net,DIRECT',
  'RULE-SET,Twitter,📱 社交媒体,no-resolve',
  'RULE-SET,Instagram,📱 社交媒体,no-resolve',
  'RULE-SET,TikTok,📱 社交媒体,no-resolve',
  'RULE-SET,YouTube,▶️ YouTube,no-resolve',
  'RULE-SET,Netflix,🎬 Netflix,no-resolve',
  'RULE-SET,Google,🔎 Google,no-resolve',
  clashAdult,
  'RULE-SET,China,DIRECT,no-resolve',
  'RULE-SET,China_Domain,DIRECT',
  'GEOIP,CN,DIRECT',
  'MATCH,🐟 漏网之鱼'
];
const shadowNonAi=shadowRules.filter(r=>!isAiRule(r));
const clashNonAi=clash.rules.filter(r=>!isAiRule(r));
assert(JSON.stringify(shadowNonAi)===JSON.stringify(expectedShadowNonAi),'Shadowrocket non-AI rule sequence drift');
assert(JSON.stringify(clashNonAi)===JSON.stringify(expectedClashNonAi),'Clash non-AI rule sequence drift');
console.log('PASS: Shadowrocket and Clash parity checks (no Advertising)');
