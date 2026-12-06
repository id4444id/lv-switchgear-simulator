type Target = {scope:string;id:string;node:HTMLButtonElement;collapsed:boolean};
type ReturnIntent = {scope:string;id:string;delivered:HTMLButtonElement|null};
/** At most five actual summary refs and one return intent, owned above Canvas. */
export function createSupplyObservationFocus(){
 const targets=new Map<string,Target>();
 let intent:ReturnIntent|null=null;
 let scene:{scope:string;selection:string|null;root:HTMLElement|null;canReturn:boolean}|null=null;
 let observer:MutationObserver|null=null;
 let listeningDocument:Document|null=null;
 const targetKey=(scope:string,id:string)=>`${scope}/${id}`;
 const stopObserver=()=>{observer?.disconnect();observer=null;};
 const cancel=()=>{
  intent=null;stopObserver();
  if(listeningDocument){listeningDocument.removeEventListener('pointerdown',cancel,true);listeningDocument.removeEventListener('keydown',cancel,true);listeningDocument.removeEventListener('focusin',otherFocus,true);listeningDocument=null;}
 };
 const otherFocus=(event:FocusEvent)=>{
  if(!intent)return;
  const node=targets.get(targetKey(intent.scope,intent.id))?.node;
  if(event.target!==node&&event.target!==listeningDocument?.body&&event.target!==listeningDocument?.documentElement)cancel();
 };
 const watchConnection=()=>{
  if(observer||!scene?.root||!intent)return;
  observer=new MutationObserver(claim);
  // Only actual portal mount/removal can retry; never observe per-frame style writes.
  observer.observe(scene.root,{subtree:true,childList:true});
 };
 const claim=()=>{
  if(!intent||!scene||scene.scope!==intent.scope||!scene.canReturn||scene.selection)return;
  const target=targets.get(targetKey(intent.scope,intent.id));
  if(!target?.collapsed||!target.node.isConnected){watchConnection();return;}
  if(target.node.ownerDocument.activeElement!==target.node)target.node.focus({preventScroll:true});
  if(target.node.ownerDocument.activeElement===target.node){intent.delivered=target.node;stopObserver();}
  else watchConnection();
 };
 return {
  request(scope:string,id:string,dismiss:()=>void){
   cancel();intent={scope,id,delivered:null};
   const doc=targets.get(targetKey(scope,id))?.node.ownerDocument;
   if(doc){listeningDocument=doc;doc.addEventListener('pointerdown',cancel,true);doc.addEventListener('keydown',cancel,true);doc.addEventListener('focusin',otherFocus,true);}
   // Publish before dismiss: an external-store update can synchronously commit the other React root.
   dismiss();claim();
  },
  register(scope:string,id:string,node:HTMLButtonElement,collapsed:boolean){
   const key=targetKey(scope,id),target={scope,id,node,collapsed};targets.set(key,target);claim();
   return()=>{
    if(targets.get(key)===target)targets.delete(key);
    // Html removes its portal before unmounting its React root. ActiveElement may already be body.
    if(intent?.delivered===node){intent.delivered=null;watchConnection();}
   };
  },
  commitScene(scope:string,selection:string|null,root:HTMLElement|null,canReturn:boolean){
   if(intent){
    const sameRegion=selection&&intent.id!=='GEN'&&selection.startsWith(intent.id.slice(1)+'AA');
    if(intent.scope!==scope||(selection&&!sameRegion))cancel();
   }
   scene={scope,selection,root,canReturn};
   for(const [id,target] of targets)if(target.scope!==scope)targets.delete(id);
   claim();
  },
  isReturnTarget(scope:string,id:string){return intent?.scope===scope&&intent.id===id;},
  dispose(){cancel();targets.clear();scene=null;},
 };
}
export type SupplyObservationFocus=ReturnType<typeof createSupplyObservationFocus>;
