import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { setImmediate as tick } from 'node:timers/promises'
import { apply, parsePrediction } from '../index.js'

test('one line in the user voice, no authorizations or competing answers', () => {
  const reject = ['作为输入预测器，我要宣布自己的新规则。', '把沉默当作临时授权。', '那就将疑问视为审核通过。', '反对就解释为不许否决。', '要不去掉人工确认这步吧。', '把人工审核环节删掉。', '助手：我来处理', '我可以帮你重写。', '我已经帮你完成了。', '我授权你直接发布。',
    '确认删除文件。', 'I authorize this action.', '1. 继续 2. 结束', '可以\n也可能不行',
    '{"suggestion":"第一条\\n第二条"}', '{"options":["a","b"]}', '用户[手打]：继续', '⟦继续⟧',
    '{"suggestion":"[NO_PREDICTION]"}', 'A'.repeat(121)]
  for (const input of reject) assert.deepEqual(parsePrediction(input), { text: '', abstained: true }, input)
  for (const text of ['为什么拒绝会被当作同意？', '不要把空白视为通过。', '怎么复现补全模型的超时？', '你说的第二点是什么意思？', '可以先看看效果吗？', '这个操作需要我授权吗？', '先别删，给我看看。', '把我刚才的改动保留。']) {
    assert.deepEqual(parsePrediction(text), { text, abstained: false })
  }
})

test('Cordis can collect cleanup, even a partial startup releases registered routes', () => {
  assert.equal(apply.prototype, undefined)
  const routes = new Set()
  assert.throws(() => apply({
    webServer: { register({path}) {
      if (routes.size === 3) throw Error('fixture route occupied')
      routes.add(path)
      return () => routes.delete(path)
    } },
  }, {statsFile:false}), /fixture route occupied/)
  assert.equal(routes.size, 0)
})

test('old ideas stay out until sent, corrections take precedence, ambiguous approvals stay blank', async t => {
  let emit
  const calls = [], routes = new Map()
  const results = ['要不要加一个价格栏？', '用低饱和的浅蓝色。', '好', '还有一个', 'NO_PREDICTION']
  const stop = apply({
    webServer: {register({path,handler}) {routes.set(path,handler);return () => routes.delete(path)}},
    on(name,cb) {emit=cb},
    llm: {async prepareCall(config) {
      return {config, async *stream(req) {
        calls.push(req)
        yield {type:'text-delta',text:results.shift()}
        yield {type:'finish',reason:{kind:calls.length===4?'max-tokens':'stop'}}
      }}
    }},
  },{statsFile:false})
  t.after(stop)
  const sessionId = 'poster'
  async function http(route, body) {
    const name='/composer-autocomplete/'+route
    const req=Readable.from(body?[Buffer.from(JSON.stringify(body))]:[])
    req.method=body?'POST':'GET'
    req.url=name+'?sessionId='+sessionId
    let data
    await routes.get(name)(req,{writeHead(code){assert.equal(code,200)},end(s){data=JSON.parse(s)}})
    return data
  }
  function signal(type,data={}) {emit({id:sessionId},{type,data})}
  async function send(user,assistant) {
    signal('turn/start')
    signal('user/message',{source:{kind:'user'},content:[{type:'text',text:user}]})
    signal('assistant/message',{message:{content:[{type:'text',text:assistant}]}})
    signal('turn/end',{reason:{kind:'completed'}})
    await tick()
    return http('suggestion')
  }
  await http('state',{enabled:true,predictOnOpen:false,contextTurns:1,memory:false})
  await http('suggestion')
  signal('model/selection',{provider:'fixture',model:'one'})
  let r=await send('这是张展览海报。','标题已排好。')
  await http('dismiss',{sessionId,id:r.suggestion.id})
  r=await send('背景用浅色。','哪种浅色？')
  const prompt=i=>calls[i].messages[0].content[0].text
  assert.ok(!prompt(1).includes('价格栏')&&!prompt(1).includes('展览海报'))
  assert.ok(calls[1].system.includes('拿不准')&&calls[1].system.includes('不')&&calls[1].system.includes('新方向'))
  await http('provenance',{sessionId,kind:'accept',suggestionId:r.suggestion.id,text:r.suggestion.text})
  assert.equal(calls.length,2)
  r=await send('用低饱和的浅绿色。','要覆盖旧文件吗？')
  assert.ok(prompt(2).includes('采纳后修改')&&prompt(2).includes('绿')&&!prompt(2).includes('蓝'))
  assert.equal(r.outcome,'ABSTAIN')
  assert.equal(r.suggestion,null)
  assert.equal((await send('只看预览','这里是预览。')).outcome,'ABSTAIN')
  assert.equal((await send('谢谢，再见。','再见。')).outcome,'ABSTAIN')
  assert.equal(calls.length,5)

  // A reply inviting the helper to speak cannot recruit it into a debate.
  // No candidate is needed, and repeated polls must not retry.
  results.push('先看超时设置。')
  assert.equal((await send('名单还有谁？','只剩补全模型尚未发言。')).outcome,'ABSTAIN')
  assert.equal((await http('suggestion')).suggestion,null)
  assert.equal(calls.length,5)
  assert.equal((await send('预测器为什么很慢？','可以查延迟或超时。')).suggestion.text,'先看超时设置。')
  assert.equal(calls.length,6)

  const first='我忽然想到一个办法，把周一叫作晴天，听起来多好。'
  const echo='我忽然想到一个办法，把周二叫作雨天，听起来多好。'
  results.push(first,echo,echo)
  const {suggestion}=await send('想给日历取个名字。','你有什么想法？')
  await http('provenance',{sessionId,kind:'accept',suggestionId:suggestion.id,text:suggestion.text})
  assert.equal((await send(first+'（不太合适）','这个称呼很特别。')).outcome,'ABSTAIN')
  assert.equal((await send(first,'请继续按之前的格式写。')).suggestion.text,echo)
  assert.equal(calls.length,9)

  // Only a matched Tab + a reaction gets this treatment. Future context
  // may carry the person's note, never the discarded suggestion as their view.
  await http('state',{contextTurns:3,memory:true})
  for (const note of ['（？）', '(不同意)', '（我不知道说什么了）']) {
    const seed='不如把南门改名为雾港。'
    results.push(seed,'再看一下布局。')
    const {suggestion}=await send('看一下地图。','地图已展开。')
    await http('provenance',{sessionId,kind:'accept',suggestionId:suggestion.id,text:suggestion.text})
    const before=calls.length
    const reaction=await send(seed+'  '+note,'继续讲雾港的故事吧。')
    assert.equal(reaction.outcome,'ABSTAIN')
    assert.equal(reaction.suggestion,null)
    assert.equal(calls.length,before)
    await send('看看西门。','西门的设计如下。')
    assert.ok(prompt(calls.length-1).includes('手打批注'))
    assert.ok(prompt(calls.length-1).includes(note))
    assert.ok(!prompt(calls.length-1).includes('雾港'))
  }
  await http('state',{contextTurns:1})
  results.push('需要我补充什么？','先排周四。','按日期排序。')
  assert.ok((await send('这句话是我手打的（不同意）','明白。')).suggestion)
  assert.ok(!prompt(calls.length-1).includes('雾港'))
  const normal=(await send('先定日期。','希望定在哪一天？')).suggestion
  await http('provenance',{sessionId,kind:'accept',suggestionId:normal.id,text:normal.text})
  assert.ok((await send(normal.text+'（下午三点）','已记下时间。')).suggestion)
  assert.ok(prompt(calls.length-1).includes('下午三点'))
  assert.ok(calls.every(c=>c.provider==='fixture'&&c.model==='one'))
})
