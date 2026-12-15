import fs from 'node:fs';import path from 'node:path';import {unified} from 'unified';import remarkParse from 'remark-parse';import yaml from 'js-yaml';
const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(d,e.name)):/\.mdx?$/.test(e.name)?[path.join(d,e.name).replaceAll('\\','/')]:[]);
const txt=n=>n.type==='code'?'':n.value??n.children?.map(txt).join('')??'';
const files=[...walk('docs'),...walk('blog')],items=[],parser=unified().use(remarkParse);
for(const file of files){const raw=fs.readFileSync(file,'utf8').replaceAll('\r\n','\n'),fm=raw.match(/^---\n([\s\S]*?)\n---\n/);let meta={};try{if(fm)meta=yaml.load(fm[1])??{};}catch{}
const body=fm?raw.slice(fm[0].length):raw,offset=fm?fm[0].split('\n').length-1:0,nodes=parser.parse(body).children,prose=nodes.filter(n=>n.type!=='code').map(txt).join('\n'),title=String(meta.title??txt(nodes.find(n=>n.type==='heading')??{})??file);
const sections=[];for(let i=0;i<nodes.length;i++){const n=nodes[i];if(n.type!=='heading')continue;let j=i+1;while(j<nodes.length&&!(nodes[j].type==='heading'&&nodes[j].depth<=n.depth))j++;const children=nodes.slice(i+1,j),p=children.filter(n=>n.type!=='code').map(txt).join('\n');sections.push({title:txt(n),level:n.depth,line:n.position.start.line+offset,paragraphs:children.filter(c=>c.type==='paragraph').length,code:children.filter(c=>c.type==='code').length,list:children.some(c=>c.type==='list'),nested:children.some(c=>c.type==='heading'),empty:children.length===0,causal:/因为|由于|因此|例如|假设|如果|之所以|先.+再|输入.+输出|导致|从而|意味着/.test(p),prose:p});}
const headings=sections.map(s=>({title:s.title,level:s.level,line:s.line})),codes=nodes.filter(n=>n.type==='code');
const blog=file.startsWith('blog/'),personal=blog&&!/Redis|Linux|Kubernetes|vLLM|MySQL|部署|故障|源码|数据库|网络|GPU|容器|性能|etcd|架构|系统原理/i.test(title);
// A technical article ending in “索引/导航” is not necessarily a course index.
const guide=!blog&&(/\/(?:00-[^/]+|intro)\.mdx?$/.test(file)||/学习路线|学习地图|文档导读|本章导读/.test(title));
const kind=personal?'personal':guide?'guide':/\/commands\//.test(file)||/命令参考|命令详解/.test(title)?'reference':/参数(全|详|体系|参考)|全参数|选项参考/.test(title)?'parameters':/部署|安装/.test(title)?'deployment':/故障|排障|Runbook/i.test(title)?'troubleshooting':/备份|恢复|容灾/.test(title)?'recovery':'technical';
const dimensions={architecture:/架构|组件|分层|模块|拓扑|结构|控制面|数据面/.test(prose),mechanism:/原理|机制|执行链|数据路径|因果|为什么|执行过程|工作流程|处理流程/.test(prose),flow:/路径|链路|流程|时序|生命周期|请求.*→|数据流|执行顺序|调用链/.test(prose),application:/场景|适用|用途|应用|用来|用于|实践|实战/.test(prose),tradeoff:/取舍|代价|权衡|边界|不支持|不适用|风险|限制|局限/.test(prose),configuration:/参数|配置|选项|默认/.test(prose),interpretation:/输出|返回|观察|表示|判断|对照|解释/.test(prose),diagnosis:/故障|排查|瓶颈|恢复|诊断/.test(prose),references:/https?:\/\//.test(body)};
const flags=[];const add=(id,s)=>flags.push({id,line:s?.line??offset+1,evidence:s?.prose?.slice(0,220)??''});
if(!guide&&!personal){
const compressed=sections.filter(s=>s.level===2&&!s.nested&&s.paragraphs===1&&!s.code&&!s.list&&!s.causal&&!/参考|练习|验收|小结|总结|阅读/.test(s.title)&&!/[|]|!\[|<img|<svg/.test(s.prose));if(compressed.length>=3)add('compressed-multitopic',{line:compressed[0].line,prose:compressed.map(s=>s.title+':'+s.prose).join(';')});
for(const s of sections.filter(s=>s.empty&&s.level>1))add('empty-section',s);
if(kind==='parameters'&&(!/默认|default/i.test(prose)||!/单位|字节|毫秒|秒|MiB|GiB|token|百分比/i.test(prose)||!/边界|范围|限制|不支持|互斥|版本/.test(prose)))add('parameter-dimensions');
if(kind==='deployment'&&!/验证|验收|检查|健康|确认|status|health|ready|curl|SELECT 1/i.test(body))add('deployment-validation');
if(kind==='deployment'&&!/失败|错误|回滚|恢复|风险|排查|注意|边界|备份/.test(prose))add('deployment-failure-boundary');
if(kind==='troubleshooting'&&!codes.length&&!/examples\/|示例源码|配置样例|日志片段/.test(body))add('diagnostic-artifact');
if(kind==='recovery'&&!/校验|验证|验收|对账|一致性检查|数据完整|抽样|checksum/i.test(prose))add('recovery-acceptance');
if(kind==='reference'&&codes.length&&!codes.some(c=>/^(?:text|console|output|json|yaml|xml|sql|csv|jsonl)$/i.test(c.lang??''))&&!/输出|返回|结果|显示|示意/.test(prose))add('command-output');
const scaffold=prose.match(/.{0,40}(?:TODO|待补充|待完善|后续补充|面试|岗位职责|一眼找到|网站与本地).{0,100}/);if(scaffold)add('scaffolding',{prose:scaffold[0]});
for(const s of sections.filter(s=>/练习|验收题|自测|思考题|复习题/.test(s.title))){const tail=raw.split('\n').slice(s.line-1).join('\n');if(/[?？]/.test(s.prose)&&!/(?:参考)?答案|参考解答|解答[：:]|\*\*(?:问|答)[：:]|(?:^|\n)(?:答|解)[：:]|<summary[^>]*>[^<]*(?:答案|解答)/m.test(tail)){add('exercise-answer',s);break;}}
}
const links=[...body.matchAll(/(?<!!)\[[^\]\n]*\]\(([^)\s]+)(?:\s+[^)]*)?\)/g)].map(m=>m[1]);
items.push({file,title,domain:blog?'blog':file.split('/')[1]??'root',kind,dimensions,flags,headings,codeBlocks:codes.length,mermaid:codes.filter(c=>c.lang==='mermaid').length,images:(body.match(/!\[/g)??[]).length,questionMarkers:(prose.match(/^\*\*(?:问|问题)[：:]/gm)??[]).length,links,sections,chars:prose.length,prose,body});
}


import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
const argv=process.argv.slice(2);
let recordDir,decisionsFile;
for(let n=0;n<argv.length;n++){
 if(argv[n]==='--record-dir'){if(!argv[n+1])throw Error('Missing record directory');recordDir=path.resolve(argv[++n]);}
 else if(argv[n]==='--decisions'){if(!argv[n+1])throw Error('Missing decisions file');decisionsFile=path.resolve(argv[++n]);}
 else throw Error('Usage: node scripts/checks/audit-learning-goals.mjs [--record-dir OUTSIDE_REPOSITORY] [--decisions JSON]');
}
const root=path.resolve('.');
if(recordDir&&(recordDir===root||recordDir.startsWith(root+path.sep)))throw Error('Audit records must stay outside the repository.');
const decisions=decisionsFile?JSON.parse(fs.readFileSync(decisionsFile,'utf8')):{reviews:[]};
const byFile=new Map((decisions.reviews??[]).map(x=>[x.file,x]));
if(byFile.size!==(decisions.reviews??[]).length)throw Error('Duplicate review file');
const actions={
 'compressed-multitopic':'逐节核对是否只有结论：有缺口时补对象/状态变化、一个连贯输入案例和代价；已有后半篇推导或主文章覆盖则记录保留依据。',
 'exercise-answer':'逐题检查显式答案及无前缀答案；确实缺失时用正文语义解答，不把问题复述成答案。',
 'command-output':'核对命令是否应有输出；有稳定字段时补标明为示意的回复及解读，成功通常静默时解释退出码和旁证。',
 'diagnostic-artifact':'区分故障取证篇与概念方法篇；前者补命令/样例/输出定位，后者不为通过规则硬塞命令。',
 'deployment-validation':'核对是否真是安装步骤；若是，补配置生效、服务健康和业务结果判据；拓扑比较文不强行改为安装手册。',
 'recovery-acceptance':'区分数据恢复、流式重连与panic Recovery；只按本篇真实恢复对象补一致性与完成条件。',
 'parameter-dimensions':'补适用版本、单位、默认/解析后取值和互斥边界，不能把参数名命中当解释充分。',
 'deployment-failure-boundary':'补安装失败的识别、证据保留与兼容回退条件，不承诺回滚镜像即可回滚数据。',
 'scaffolding':'核对上下文，保留API名和故障证据不完整的真实限制；删去作者写作安排，不猜缺失版本。',
 'empty-section':'检查图片/MDX组件是否承载正文；确实空缺时补内容或合并标题。'
};
const records=items.map(i=>{
 const sha256=crypto.createHash('sha256').update(fs.readFileSync(i.file)).digest('hex'),decision=byFile.get(i.file);
 if(decision?.currentSha256&&decision.currentSha256!==sha256)throw Error('Stale review: '+i.file);
 for(const marker of decision?.requiredMarkers??[])if(!i.body.includes(marker))throw Error('Missing revision marker: '+i.file+': '+marker);
 const flags=i.flags.map(f=>({...f,action:actions[f.id]}));
 const defaultAction=i.kind==='personal'?'个人随笔不套技术原理标准，保留不动。':i.kind==='guide'?'检查阅读顺序、前置条件与主文章入口，不复制所有专题正文。':i.kind==='reference'?'核对对象、参数影响、输出/退出码及安全边界，并链接对应原理。':'按本篇主题检查组件通信、状态/数据路径、设计取舍和应用；仅有关键词不作为通过依据。';
 return {file:i.file,title:i.title,domain:i.domain,kind:i.kind,sha256,structuralRead:true,semanticReview:decision?.extent??'not-recorded',status:decision?.status??(flags.length?'triage-pending':'no-rule-finding-not-certified'),plan:decision?.plan??[defaultAction,...new Set(flags.map(f=>f.action))],decision:decision??null,dimensionsSignals:i.dimensions,flags,headings:i.headings};
});
for(const file of byFile.keys())if(!records.some(r=>r.file===file))throw Error('Unknown review file: '+file);
const domains={};for(const r of records){const d=domains[r.domain]??={total:0,candidates:0,reviewed:0};d.total++;if(r.flags.length)d.candidates++;if(r.semanticReview!=='not-recorded')d.reviewed++;}
const result={date:decisions.lastReviewed??null,sourceCommit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),method:'Every source read and parsed. Rule candidates require semantic disposition; no length threshold, keyword-based depth pass or claim of full source/fact certification.',totals:{sources:records.length,docs:records.filter(r=>r.file.startsWith('docs/')).length,personal:records.filter(r=>r.kind==='personal').length,candidates:records.filter(r=>r.flags.length).length,recordedReviews:byFile.size},domains,records};
if(recordDir){
 fs.mkdirSync(recordDir,{recursive:true});
 fs.writeFileSync(path.join(recordDir,'inventory.json'),JSON.stringify(result,null,2)+'\n');
 const quote=x=>'"'+String(x).replaceAll('"','""')+'"';
 const csv=[['file','title','kind','status','semantic_review','plan'],...records.map(r=>[r.file,r.title,r.kind,r.status,r.semanticReview,r.plan.join('；')])].map(row=>row.map(quote).join(',')).join('\r\n');
 fs.writeFileSync(path.join(recordDir,'all-articles.csv'),'\ufeff'+csv+'\r\n');
}
console.log(JSON.stringify({totals:result.totals,domains,recordDir:recordDir??null,boundary:result.method},null,2));
