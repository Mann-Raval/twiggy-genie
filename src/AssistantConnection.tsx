import { Dialog } from './Dialog'
import { Copy, Link2, Plug, X } from 'lucide-react'
import { useRef, useState } from 'react'

type Connection = { expiresAt: string | null; token?: string }

export function AssistantConnection() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [connection, setConnection] = useState<Connection | null>(null)
  const [revealed, setRevealed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const endpoint = new URL('/mcp', window.location.origin).href
  const configuration = JSON.stringify({ mcpServers: { twiggy: { url: endpoint, headers: {
    Authorization: `Bearer ${connection?.token ?? 'YOUR_TWIGGY_TOKEN'}`,
  } } } }, null, 2)

  async function update(method: 'GET' | 'POST' | 'DELETE') {
    setBusy(true)
    setStatus('')
    setError('')
    try {
      const response = await fetch('/api/assistant/connection', { method })
      const result = response.status === 204 ? { expiresAt: null } : await response.json()
      if (!response.ok) throw new Error(result.error ?? 'Couldn’t update your assistant connection.')
      setConnection(result)
      if (method !== 'GET') setRevealed(false)
      if (method === 'DELETE') setStatus('Connection revoked.')
      if (method === 'POST') setStatus('Connection created. Copy the configuration before closing.')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Couldn’t update your assistant connection.')
    } finally { setBusy(false) }
  }

  async function copy(value: string, label: string) {
    setError('')
    try {
      await navigator.clipboard.writeText(value)
      setStatus(`${label} copied.`)
    } catch {
      setError('Clipboard access is unavailable. Select the text and copy it manually.')
      if (connection?.token) setRevealed(true)
    }
  }

  return <>
    <button className="workspace-action" type="button" onClick={() => {
      dialog.current?.showModal()
      void update('GET')
    }}><Plug size={16} aria-hidden="true" /> Connect an assistant</button>
    <Dialog ref={dialog} className="assistant-dialog" aria-labelledby="assistant-title"
      dismissDisabled={busy} onClose={() => {
        setConnection(null)
        setRevealed(false)
        setStatus('')
        setError('')
      }}>
      <button className="close" type="button" aria-label="Close assistant setup" disabled={busy} onClick={() => dialog.current?.close()}><X size={20} /></button>
      <h2 id="assistant-title">Use Twiggy in your assistant</h2>
      <p>Connect Cursor, MCP Inspector, or another client that supports remote MCP with an authorization header.</p>
      <label htmlFor="assistant-endpoint">MCP server URL</label>
      <div className="assistant-copy-row">
        <input id="assistant-endpoint" readOnly value={endpoint} />
        <button className="workspace-action" type="button" onClick={() => void copy(endpoint, 'Server URL')}><Link2 size={16} aria-hidden="true" /> Copy URL</button>
      </div>
      <p>{connection?.expiresAt
        ? `Connection expires ${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(connection.expiresAt))}.`
        : 'Create a 24-hour token for your Twiggy account.'} Keep it private.</p>
      <div className="assistant-actions">
        {connection?.token
          ? <button type="button" className="primary" disabled={busy} onClick={() => void copy(configuration, 'Cursor configuration')}><Copy size={16} aria-hidden="true" /> Copy Cursor config</button>
          : <button type="button" className="primary" disabled={busy || !connection} onClick={() => void update('POST')}>{connection?.expiresAt ? 'Replace connection token' : 'Create connection token'}</button>}
        {connection?.token && <button type="button" className="workspace-action" onClick={() => setRevealed(value => !value)}>{revealed ? 'Hide configuration' : 'Show configuration'}</button>}
        {connection?.expiresAt && <button type="button" className="workspace-action" disabled={busy} onClick={() => void update('DELETE')}>Revoke connection</button>}
      </div>
      {revealed && <textarea className="assistant-config" aria-label="Cursor MCP configuration" readOnly value={configuration} rows={9} />}
      {status && <p role="status">{status}</p>}
      {error && <p className="notice" role="alert">{error}</p>}
    </Dialog>
  </>
}
