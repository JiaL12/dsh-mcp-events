import { descriptors } from './wire.js';

class Controls {
  typertRemote = Object.freeze({service:this,serviceKey:'mcpEventsControl',namespace:'mcpEventsControl'});
  constructor(service) {this.service=service;}
  snapshot() {
    return this.service.status().subscriptions.map(({cursor,...row}) => ({...row,checkpoint:Boolean(cursor)}));
  }
  overview() {return this.service.overview();}
  history(query) {return this.service.history(query);}
  testConnection(id) {return this.service.testConnection(id);}
  targets() {return this.service.targets();}
  validateRoute(route) {return this.service.validateRoute(route);}
  validateConnection(connection) {return this.service.validateConnection(connection);}
  pause(id) {return this.service.cancel(id);}
  prepareRemoval(id) {return this.service.prepareRemoval(id);}
  resume(id) {return this.service.resume(id);}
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

