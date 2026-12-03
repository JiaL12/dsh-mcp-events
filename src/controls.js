import { descriptors } from './wire.js';

class Controls {
  typertRemote = Object.freeze({service:this,serviceKey:'mcpEventsControl',namespace:'mcpEventsControl'});
  constructor(service) {this.service=service;}
  snapshot() {
    return this.service.status().subscriptions.map(({cursor,...row}) => ({...row,checkpoint:Boolean(cursor)}));
  }
  overview() {return this.service.overview();}
  chatDrafts() {return this.service.chat.list();}
  readChatDraft(id) {return this.service.chat.read(id);}
  history(query) {return this.service.history(query);}
  testConnection(id) {return this.service.testConnection(id);}
  hostConnections() {return this.service.hostConnections();}
  dryRun(request) {return this.service.dryRun(request);}
  diagnostics() {return this.service.diagnostics();}
  pendingDisposition(id) {return this.service.pendingDisposition(id);}
  discardPending(request) {return this.service.discardPending(request);}
  receiptTarget(request) {return this.service.receiptTarget(request);}
  targets() {return this.service.targets();}
  validateRoute(route) {return this.service.validateRoute(route);}
  validateConnection(connection) {return this.service.validateConnection(connection);}
  pause(id) {return this.service.cancel(id);}
  prepareRemoval(id) {return this.service.prepareRemoval(id);}
  reviewRemoval(id) {return this.service.reviewRemoval(id);}
  confirmRemoval(request) {return this.service.confirmRemoval(request);}
  resume(id) {return this.service.resume(id);}
  watchCatalog(id,signal) {return this.service.watchCatalog(id,signal);}
  describe(id) {return this.service.describe(id);}
  describeRoute(id) {return this.service.describeRoute(id);}
  discover(id) {return this.service.discover(id);}
}

export function mountControls(root,service) {
  root.inject(['typert'],ctx => {
    ctx.provide('mcpEventsControl',new Controls(service));
    ctx.typert.register({package:'dsh-mcp-events',face:'host',schemas:[],model:{services:[],events:[],objects:[]},invocations:descriptors});
  });
}

