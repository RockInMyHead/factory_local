'use strict';

// Keep X/Z column order and legacy CSV unchanged. Zero is a measured
// height and must remain distinguishable from a missing Y.
function coordinates({x,y,z}) {
  return y == null ? {x,z} : {x,y,z};
}

function matches(point, ref, companyId, trackerId) {
  return point && point.companyId===companyId && point.userId===null &&
    point.trackerId===trackerId && point.source===ref.source &&
    point.x===ref.x && point.z===ref.z && point.id===ref.id &&
    (ref.y == null ? point.y == null : point.y===ref.y);
}

function csvHeader(spatial) {
  const columns='sent_utc,received_utc,server_id,tracker_id,http_status,post_ms,x_m,z_m,rms_m,boot,seq21,seq22,seq23,seq24,m21,m22,m23,m24,age21_ms,age22_ms,age23_ms,age24_ms,excluded_anchor,source,consistency_m,local_bias_m,innovation_m,max_residual_m';
  return columns + (spatial ? ',y_m,gdop' : '') + '\n';
}

function csvRow(sent, received, point, ms, fix) {
  const {cursor,metres,ages,rms}=fix;
  const {motion}=cursor;
  const columns=[sent,received,point.id,point.trackerId,201,ms,point.x,point.z,
    rms,cursor.boot,...cursor.seqs,...metres,...ages,motion.excludedAnchor ?? '',
    point.source,motion.consistency,motion.localBias,motion.innovation,motion.maxResidual];
  if(cursor.spatial) columns.push(point.y,motion.gdop);
  return columns.join(',')+'\n';
}

module.exports={coordinates,matches,csvHeader,csvRow};
