import { useEffect, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { AiVaultSession } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import { sessionPromptPreview } from '../../../../../../shared/ai-vault/session-display/ai-vault-session-display'
import { conversationRoleLabel } from './ai-vault-session-row-display'

export function ForkFirstPromptPreview({
  session,
  compact
}: {
  session: AiVaultSession
  compact: boolean
}) {
  const t = useTranslate()
  const { agent, filePath, executionHostId, sessionId, codexHome, messageCount } = session
  const preview = sessionPromptPreview(session)?.text
  const [loaded, setLoaded] = useState<string>()
  useEffect(() => {
    if (
      preview ||
      loaded ||
      executionHostId !== 'local' ||
      !filePath ||
      !messageCount ||
      !window.api.aiVault.getFirstUserPrompt
    ) {
      return
    }
    // Older caches and tail-only providers lack an opening preview. Skip rows scrolled past.
    let active = true
    const timer = window.setTimeout(() => {
      void window.api.aiVault
        .getFirstUserPrompt({ agent, filePath, executionHostId, sessionId, codexHome })
        .then((result) => {
          if (active && result.prompt) {
            setLoaded(result.prompt.trim().slice(0, 220))
          }
        })
        .catch(() => {})
    }, 200)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [preview, loaded, agent, filePath, executionHostId, sessionId, codexHome, messageCount])
  const text = preview || loaded
  if (!text && compact) {
    return null
  }
  return (
    <div
      className={
        compact
          ? 'mt-0.5 min-w-0 line-clamp-1 text-[12px] leading-4 text-muted-foreground'
          : 'mt-0.5 min-w-0 line-clamp-2 text-[12px] leading-4 text-muted-foreground'
      }
      title={text}
    >
      {text ? (
        <>
          <span className="font-medium text-foreground/80">{conversationRoleLabel('user', t)}</span>
          <span>: {text}</span>
        </>
      ) : (
        t(
          'auto.components.right.sidebar.AiVaultSessionRow.noPreviewAvailable',
          'No conversation preview available'
        )
      )}
    </div>
  )
}
