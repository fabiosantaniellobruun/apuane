// Reproduce the isolated backlit wisp at 16.65 seconds. The eye and
// field use the film path without roll, so the test works on both hosts.
// Bottom-left readback coordinates follow a single 16 x 13 px feature.
export function checkStability(renderer,canvas,{scene},flight){
  canvas.width=1920;canvas.height=1080;
  const gl=canvas.getContext('webgl2');
  const light=scene({lighting:'moon',exposure:.62,erosion:1.43});
  const track=[[1411,818],[1410,816],[1410,815],[1409,813],[1408,812],
    [1408,810],[1407,808],[1406,806],[1405,804],[1405,802]];
  const pixels=new Uint8Array(16*13*4);
  const values=track.map(([x,y],k)=>{
    const u=((994+k)/60-16.25)/2.25;
    const camera=flight('cumulus',4.33+7.52*u,16/9);
    camera.yaw-=.122;
    camera.pitch+=.065;
    renderer.still(light,camera,10+6*u,3);
    gl.readPixels(x,y,16,13,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    if(gl.getError()!==gl.NO_ERROR)throw Error('WebGL readback failed');
    let total=0;
    for(let i=0;i<pixels.length;i+=4)total+=.299*pixels[i]+.587*pixels[i+1]+.114*pixels[i+2];
    return Math.round(total/(16*13));
  });
  const jump=Math.max(...values.slice(1).map((v,i)=>Math.abs(v-values[i])));
  if(Math.min(...values)<115||Math.max(...values)>190||jump>12)
    throw Error('Unstable wisp · '+values.join(' '));
  return {values,jump};
}
