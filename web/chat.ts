import type { ChatMessage } from '../chat.ts'
import type { GameView } from '../game.ts'

const opener = document.querySelector<HTMLButtonElement>('#chat-open')!
const dialog = document.querySelector<HTMLDialogElement>('#chat')!
const feed = document.getElementById('chat-feed')!
const input = document.querySelector<HTMLInputElement>('#message')!
const form = document.querySelector<HTMLFormElement>('#compose')!

export function createChat(send: (text: string) => Promise<Response>) {
  let game: GameView | undefined
  let latestId = 0
  const lastId = () => latestId

  function receive(inbox?: ChatMessage[]) {
    if (!game || !inbox?.length || inbox.at(-1)!.id <= lastId()) return
    const { players, viewer } = game
    const atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 32
    latestId = inbox.at(-1)!.id
    feed.replaceChildren(...inbox.map(({ from, to, text }) => {
      const row = document.createElement('li')
      const label = document.createElement('strong')
      row.classList.toggle('private', to !== null)
      if (to === null) label.textContent = from === viewer ? '我' : players[from].name
      else label.textContent = from === viewer ? `[私]你→${players[to].name}` : `[私]${players[from].name}→你`
      row.append(label, text)
      return row
    }))
    if (dialog.open) {
      if (atBottom || inbox.at(-1)!.from === viewer) feed.scrollTop = feed.scrollHeight
    }
  }

  function hide() {
    dialog.close()
    opener.hidden = true
    game = undefined
    latestId = 0
    feed.replaceChildren()
    input.value = ''
    input.readOnly = false
    input.setCustomValidity('')
  }

  function update(state: GameView, inbox?: ChatMessage[]) {
    if (game && game.viewer !== state.viewer) hide()
    if (state.actor === state.viewer && state.phase === 'counter' && state.version !== game?.version) dialog.close()
    game = state
    opener.hidden = false
    receive(inbox)
  }

  function openChat() {
    if (!game || document.querySelector('dialog[open]')) return
    dialog.show()
    feed.scrollTop = feed.scrollHeight
    input.focus()
  }
  opener.onclick = () => dialog.open ? dialog.close() : openChat()
  feed.onclick = openChat
  document.addEventListener('pointerdown', event => {
    const target = event.target as Node
    if (dialog.open && !dialog.contains(target) && !feed.contains(target) && !opener.contains(target)) dialog.close()
  })
  document.addEventListener('keydown', event => {
    if (!game || event.isComposing || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
    if (dialog.open && event.key === 'Escape') {
      event.preventDefault()
      dialog.close()
      return
    }
    if (event.key.toLowerCase() !== 't' || document.querySelector('dialog[open]')) return
    if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return
    event.preventDefault()
    openChat()
  })
  input.oninput = () => input.setCustomValidity('')
  form.onsubmit = async event => {
    event.preventDefault()
    if (input.readOnly || !game) return
    const viewer = game.viewer
    const text = input.value.trim()
    if (!text) return
    input.readOnly = true
    try {
      const response = await send(text)
      const result = await response.json()
      if (game?.viewer !== viewer) return
      if (!response.ok) throw new Error(result.error)
      receive(result.messages)
      input.value = ''
      dialog.close()
    } catch (error) {
      if (game?.viewer === viewer) {
        input.readOnly = false
        input.setCustomValidity(error instanceof Error ? error.message : '发送失败，请重试')
        if (dialog.open) input.reportValidity()
      }
    } finally {
      if (game?.viewer === viewer) input.readOnly = false
    }
  }
  return { hide, update, receive, lastId }
}
