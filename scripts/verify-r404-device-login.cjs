'use strict'
// node --import tsx scripts/verify-r404-device-login.cjs
// Never start Electron or a browser. No live authentication or service connection.
const { fixture, interleave, now, p, auth, network, outcome } = require('./lib/r404-authorization-fixture.cjs')
const { create } = require('./lib/provider-routing-fixture.cjs')
const { login, snapshot } = require('./lib/r404-device-login.cjs')
const stages = ['metadata', 'device', 'token', 'models']
const rows = []
const startAndPoll = async client => client.poll(await client.start())
const list = () => p.listProviders().map(provider => provider.id)
const active = () => fixture(create, { pair: true, activeToken: true })
const timer = setTimeout(() => { console.error('Device fixture stalled'); process.exit(2) }, 360000)

async function run(name, test) {
  const existing = new Set(list())
  const issues = []
  const expect = (ok, label) => { if (!ok) issues.push(label) }
  try {
    await test(expect)
  } catch {
    issues.push('capture error')
  } finally {
    // All providers created here live only in this process's temporary test root.
    for (const id of list()) if (!existing.has(id)) {
      auth.removeProviderAuthorizations(id)
      p.deleteProvider(id)
    }
  }
  rows.push({ name, issues })
}

async function controls(mode) {
  for (const scenario of ['accepted', 'authorization_pending', 'slow_down', 'access_denied', 'expired_token',
    'elapsed', 'unavailable', 'overlap', 'expires-in-flight']) {
    await run(mode + '/control/' + scenario, async expect => {
      const id = mode === 'provider' ? create({ token: undefined }).id : undefined
      const options = ['overlap','expires-in-flight'].includes(scenario) ? {pause:'token'}
        : ['authorization_pending','slow_down','access_denied','expired_token'].includes(scenario) ? {reply:scenario}
          : {unavailable:scenario==='unavailable'}
      const client = login(id, options)
      const flow = await client.start()
      const { calls } = client.remote
      expect(calls.join() === 'metadata,device' && flow.flowId && !('deviceAuthId' in flow), 'start')
      let accepted
      if (scenario === 'overlap' || scenario === 'expires-in-flight') {
        const first = outcome(client.poll(flow))
        let second
        try {
          const reached = await Promise.race([client.remote.reached.then(()=>true), first.then(()=>false)])
          expect(reached, 'unreached')
          second = outcome(client.poll(flow, scenario === 'overlap' ? now + 20000 : flow.expiresAt))
        } finally { client.remote.resume() }
        const [a,b] = await Promise.all([first,second])
        expect(calls.filter(x => x==='token').length === 1, 'duplicate exchange')
        if (scenario === 'overlap') {
          expect(a.ok && b.ok && (b.value.status === 'pending' || b.value.provider.id === a.value.provider.id), 'concurrent result')
          accepted = a.value
        } else {
          expect(!a.ok && !b.ok && !calls.includes('models'), 'late exchange')
        }
      } else if (['access_denied','expired_token','elapsed'].includes(scenario)) {
        const result = await outcome(client.poll(flow, scenario==='elapsed' ? flow.expiresAt : now))
        expect(!result.ok && calls.length === (scenario==='elapsed' ? 2 : 3), 'refusal')
        if (id) expect(p.getProvider(id).authorization?.status === (scenario==='access_denied'?'error':'expired'), 'status')
      } else if (scenario === 'authorization_pending' || scenario === 'slow_down') {
        const pending = await client.poll(flow)
        const early = await client.poll(flow, pending.nextPollAt-1)
        expect(pending.status === 'pending' && pending.nextPollAt > now+1 &&
          early.nextPollAt === pending.nextPollAt && calls.length === 3, 'cooldown')
        accepted = await client.poll(flow, pending.nextPollAt)
      } else accepted = await client.poll(flow)
      if (accepted) {
        expect(client.bound(accepted) && list().length === 1 && calls.filter(x=>x==='models').length === 1, 'commit')
        if (scenario === 'unavailable') expect(accepted.provider.models.includes(id?'gpt-4o':'grok-4'), 'fallback')
      } else {
        expect(list().length === Number(!!id) && (!id || !p.getProvider(id).authorization?.accountId), 'partial login')
      }
      const seen = calls.length
      expect(!(await outcome(client.poll(flow,now+30000))).ok && calls.length === seen, 'consumed')
    })
  }
}

async function overlap(mode, stage, change, reply) {
  await run([mode, stage, change, reply].filter(Boolean).join('/'), async expect => {
    const c = mode === 'provider' ? active() : undefined
    const client = login(c?.id, { pause:stage, principal:c?.a, reply })
    const prior = snapshot()
    const atStart = stage === 'device' || stage === 'metadata'
    const flow = atStart ? undefined : await client.start()
    let after, limit, winner
    const operation = () => atStart ? client.start() : client.poll(flow)
    const result = await interleave(client.remote, operation, async () => {
      limit = client.remote.calls.length
      expect(limit === stages.indexOf(stage)+1, 'unreached')
      if (stage === 'models') expect(snapshot() === prior, 'early publication')
      if (change === 'supersede' || change === 'failed replacement') {
        const failed = change === 'failed replacement'
        const next = login(c?.id, failed ? {reply:'device_failed'} : {})
        if (failed) expect(!(await outcome(next.start())).ok, 'failed start')
        else {
          winner = await startAndPoll(next)
          expect(next.bound(winner), 'new login')
          expect(list().length === 1, 'extra connection')
        }
      } else if (change === 'revoke') c.revoke()
      else if (change === 'disable') c.disable()
      else if (change === 'change address') p.updateProvider(c.id,{baseUrl:'http://127.0.0.1:2/v1'})
      else if (change === 'switch') c.bindState()
      else if (change === 'remove') auth.removeProviderAuthorizations(c.id)
      else if (change === 'same identity') c.replace()
      else throw Error('invalid test')
      after = snapshot()
    })
    expect(!result.ok, 'late result')
    expect(client.remote.calls.length === limit, 'extra request')
    expect(snapshot() === after, 'late write')
    if (flow) {
      const seen = client.remote.calls.length
      expect(!(await outcome(client.poll(flow,now+20000))).ok && client.remote.calls.length===seen, 'old poll still live')
    }
    if (winner) expect(p.getProvider(winner.provider.id)?.authorization?.accountId===winner.account.id, 'winner lost')
  })
}

async function main() {
  for (const mode of ['provider','quick']) {
    await controls(mode)
    for (const stage of stages) {
      for (const change of ['supersede','failed replacement']) await overlap(mode,stage,change)
    }
    for (const reply of ['authorization_pending','access_denied','expired_token']) await overlap(mode,'token','supersede',reply)
  }
  for (const stage of stages) {
    for (const change of ['revoke','disable','change address','switch','remove','same identity']) {
      await overlap('provider',stage,change)
    }
  }
  for (const reply of ['access_denied','expired_token']) {
    await run('keep active login/'+reply, async expect => {
      const c = active(), prior = snapshot()
      const client = login(c.id, {reply})
      const flow = await client.start()
      expect(snapshot() === prior, 'discarded active login')
      expect(!(await outcome(client.poll(flow))).ok && snapshot() === prior, 'clobbered active login')
    })
  }
  await run('unrelated connections', async expect => {
    const a = active(), b = active()
    const clients = [login(a.id), login(b.id), login()]
    const results = await Promise.all(clients.map(startAndPoll))
    expect(list().length===3 && results.every((r,i)=>clients[i].bound(r)), 'unrelated connection affected')
  })
  const failures = rows.filter(row => row.issues.length)
  const summary = {checks:rows.length,passed:rows.length-failures.length,network:network(),failures}
  console.log(JSON.stringify(summary))
  if (rows.length !== 67 || new Set(rows.map(row=>row.name)).size !== rows.length || network() || failures.length) process.exitCode=1
}
main().catch(()=>{console.error('Device fixture aborted');process.exitCode=2}).finally(()=>clearTimeout(timer))
