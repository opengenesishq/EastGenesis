'use strict'
module.exports=({x,origin,scale,flip,center},offset,orient,project)=>project(center,orient(offset(x,origin,scale),flip))
