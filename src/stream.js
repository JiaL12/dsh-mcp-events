// An SSE frame may span network chunks; comments never reset the protocol heartbeat.
export async function readStream(response,id,onFrame,ErrorType=Error) {
  if (!response.headers.get('content-type')?.startsWith('text/event-stream')) throw new ErrorType('EXPECTED_SSE');
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let buffer='';
  for await (const chunk of response.body) {
    buffer+=decoder.decode(chunk,{stream:true});
    let end;
    while ((end=/\r?\n\r?\n/.exec(buffer))) {
      const frame=buffer.slice(0,end.index);
      buffer=buffer.slice(end.index+end[0].length);
      if(frame.length>524288)throw new ErrorType('FRAME_TOO_LARGE');
      const data=frame.split(/\r?\n/).filter(s=>s.startsWith('data:')).map(s=>s.slice(5).trimStart()).join('\n');
      if(!data)continue;
      const msg=JSON.parse(data);
      if(msg.jsonrpc!=='2.0')throw new ErrorType('INVALID_STREAM');
      if(msg.id===id)throw new ErrorType('STREAM_ENDED');
      if(msg.params?._meta?.['io.modelcontextprotocol/subscriptionId']!==id)throw new ErrorType('WRONG_STREAM');
      onFrame(msg.method,msg.params);
    }
    if(buffer.length>524288)throw new ErrorType('FRAME_TOO_LARGE');
  }
  throw new ErrorType('STREAM_DISCONNECTED');
}
