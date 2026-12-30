'use strict'
// Deterministic provider-shaped frames. No socket, browser or SDK client.
module.exports = function memoryStream(protocol, id, text, tool, model = 'harbor-model') {
  const rows = []
  const send = value => rows.push('data: ' + JSON.stringify(value) + '\n\n')
  if (protocol === 'chat') {
    const delta = tool ? { role: 'assistant', tool_calls: [
      { index: 0, id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.input) } }
    ] } : { role: 'assistant', content: text }
    send({ choices: [{ index: 0, finish_reason: null, delta }] })
    send({ choices: [{ index: 0, finish_reason: tool ? 'tool_calls' : 'stop', delta: {} }] })
  } else if (protocol === 'responses') {
    const item = tool && { type: 'function_call', id: 'fc_' + tool.id, call_id: tool.id, name: tool.name,
      arguments: JSON.stringify(tool.input), status: 'completed' }
    if (tool) send({ type: 'response.output_item.done', output_index: 0, item })
    else send({ type: 'response.output_text.delta', delta: text })
    send({ type: 'response.completed', response: { id, status: 'completed', ...(tool ? { output: [item] } : { output_text: text }) } })
  } else {
    send({ type: 'message_start', message: { id, type: 'message', role: 'assistant', content: [], model,
      usage: { input_tokens: 10, output_tokens: 0 } } })
    send({ type: 'content_block_start', index: 0, content_block: tool
      ? { type: 'tool_use', id: tool.id, name: tool.name, input: {} } : { type: 'text', text: '' } })
    send({ type: 'content_block_delta', index: 0, delta: tool
      ? { type: 'input_json_delta', partial_json: JSON.stringify(tool.input) } : { type: 'text_delta', text } })
    send({ type: 'content_block_stop', index: 0 })
    send({ type: 'message_delta', delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 11 } })
    send({ type: 'message_stop' })
  }
  if (protocol !== 'anthropic') rows.push('data: [DONE]\n\n')
  return new Response(rows.join(''), { headers: { 'content-type': 'text/event-stream' } })
}
