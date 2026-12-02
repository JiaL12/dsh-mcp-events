// Parse SSE incrementally. A CRLF pair, a UTF-8 character or a single data
// line may span reads. Work and retained frame bytes are bounded per chunk.
export async function readStream(response,id,onFrame,ErrorType=Error) {
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let fragments=[],fields=[],bytes=0,afterCR=false;
  for await (const chunk of response.body) {
    const text=decoder.decode(chunk,{stream:true});
    if(!text.length)continue;
    let start=afterCR && text[0]==='\n'?1:0;
    afterCR=false;
    for(let i=start;i<text.length;i++){
      if(text[i]!=='\r' && text[i]!=='\n')continue;
      const part=text.slice(start,i);
      bytes+=Buffer.byteLength(part)+1;
      if(bytes>524288)throw new ErrorType('FRAME_TOO_LARGE');
      const line=fragments.length?fragments.join('')+part:part;
      fragments=[];
      if(text[i]==='\r'){
        if(text[i+1]==='\n')i++;
        else if(i+1===text.length)afterCR=true;
      }
      start=i+1;
      if(line.startsWith('data:'))fields.push(line.slice(5).replace(/^ /,''));
      if(line!=='')continue;
      bytes=0;
      if(!fields.length)continue;
      const message=JSON.parse(fields.join('\n'));
      fields=[];
      if(message?.jsonrpc!=='2.0')throw new ErrorType('INVALID_STREAM');
      if(message.id===id)return message;
      if(Object.hasOwn(message,'id') || message.params?._meta?.['io.modelcontextprotocol/subscriptionId']!==id)
        throw new ErrorType('WRONG_STREAM');
      onFrame(message.method,message.params);
    }
    if(start<text.length){
      const tail=text.slice(start);
      bytes+=Buffer.byteLength(tail);
      if(bytes>524288)throw new ErrorType('FRAME_TOO_LARGE');
      fragments.push(tail);
    }
  }
  throw new ErrorType('STREAM_DISCONNECTED');
}
