type RankedRole = { title: string; score?: { total: number } };
function learningRole(job: RankedRole) {
  return Number(/\b(?:instructional design\w*|learning (?:experience )?design\w*|lxd|e[- ]?learning|curriculum design\w*|digital learning|progettista didattico)\b/i.test(job.title));
}
export function fitOrder(a: RankedRole, b: RankedRole) {
  return learningRole(b) - learningRole(a) || (b.score?.total ?? 0) - (a.score?.total ?? 0);
}
