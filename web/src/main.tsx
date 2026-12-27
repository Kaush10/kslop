import { createRoot } from 'react-dom/client'
import { App } from './App'
import { load } from './load'
import { parse } from './router'
import './styles.css'

const render = () => createRoot(document.getElementById('root')!).render(<App />)

// The first screen appears whole. A top-level await would hang, since the pages import from this file's own chunk.
const loading = load(parse(location).view)
if (loading) void loading.catch(() => {}).then(render)
else render()
