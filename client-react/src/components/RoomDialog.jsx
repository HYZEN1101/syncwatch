import {useEffect,useRef} from 'react';
export function RoomDialog({title,message,acceptLabel='OK',cancelLabel,onAccept,onCancel}) {
  const ref=useRef(null);
  useEffect(()=>{ref.current?.showModal();},[]);
  return <dialog ref={ref} className="sw-dialog" onCancel={e=>{e.preventDefault();(onCancel||onAccept)();}}>
    <h2>{title}</h2><p>{message}</p>
    <div className="dialog-actions">
      {cancelLabel&&<button className="room-control-button" autoFocus onClick={onCancel}>{cancelLabel}</button>}
      <button className="btn-primary" onClick={onAccept}>{acceptLabel}</button>
    </div>
  </dialog>;
}
