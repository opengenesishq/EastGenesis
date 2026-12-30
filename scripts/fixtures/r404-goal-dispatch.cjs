'use strict'

// Frozen behavioral cases. No runtime imports, data or branch under test.
// sent and turns refer to the original scheduled input unless noted otherwise.
const guarded=[
  'approval-pending','sibling-unknown','sibling-unpriced','sibling-exhausted',
  'deadline-elapsed','owner-replaced','paused','withdrawn','completed'
]
const scenarios=[
  {name:'routine-healthy',sent:1,turns:1},
  {name:'approval-cleared-manual',sent:1,turns:1},
  {name:'manual-sweep-race',sent:1,turns:1},
  ...guarded.map(name=>({name,sent:0,turns:0})),
  {name:'same-text-new-input',sent:0,manual:1,turns:0},
  {name:'pause-at-final-check',sent:0,unknown:false},
  {name:'approval-at-final-check',sent:0,unknown:false},
  {name:'unknown-after-dispatch',sent:1,turns:1,unknown:true},
  {name:'sibling-month-restart',sent:0,turns:0,unknownCost:1},
  {name:'late-cost-confirmed',sent:1,turns:1,unknownCost:0},
  {name:'two-work-items',sent:2,turns:2}
]
module.exports=Object.freeze(scenarios.map(Object.freeze))
