'use strict'
module.exports = (row,choose,display,caption) =>
  caption(display(choose(row.draft,row.preset),row.masked,row.mark),row.compact,row.tip)
