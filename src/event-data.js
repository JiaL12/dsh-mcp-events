import {project} from './projection.js';
import {projectIssue} from './issue.js';

// Called with a local policy; the occurrence supplies data only.
export function selectedData(route,descriptor,data) {
  const issue = route.issue && projectIssue(data,route.issue);
  if (route.issue && !issue) return {rejection:'issue-policy'};
  if (route.projection) return project(descriptor.payloadSchema,route.projection,data);
  return {data:issue??{}};
}

