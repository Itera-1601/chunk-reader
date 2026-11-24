import { useEffect, useState } from 'react'
import Library from './Library'
import Reader from './Reader'

function readRoute(): number | null {
  const m = location.hash.match(/^#item-(\d+)$/)
  return m ? Number(m[1]) : null
}

export default function App() {
  const [itemId, setItemId] = useState<number | null>(readRoute)

  useEffect(() => {
    const onHash = () => setItemId(readRoute())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const open = (id: number) => {
    location.hash = `item-${id}`
  }
  const back = () => {
    history.replaceState(null, '', location.pathname + location.search)
    setItemId(null)
  }

  return itemId == null ? <Library onOpen={open} /> : <Reader id={itemId} onBack={back} />
}
