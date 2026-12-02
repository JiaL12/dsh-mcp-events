import {project} from './projection.js';
import {projectIssue} from './issue.js';

export function validOccurrence(event,name) {
  const record=value=>value!==null && typeof value==='object' && !Array.isArray(value);
  return record(event) && event.name===name && typeof event.eventId==='string' &&
    event.eventId.length>0 && event.eventId.length<=1024 && typeof event.timestamp==='string' &&
    event.timestamp.length<=64 && Number.isFinite(Date.parse(event.timestamp)) && record(event.data);
}

// Called with a local policy; the occurrence supplies data only.
export function selectedData(route,descriptor,data) {
  const issue = route.issue && projectIssue(data,route.issue);
  if (route.issue && !issue) return {rejection:'issue-policy'};
  if (route.projection) return project(descriptor.payloadSchema,route.projection,data);
  return {data:issue??{}};
}

