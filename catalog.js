// Existing jobs and CLI requests without an explicit route use Codex. Never
// switch providers implicitly: a different route may have different billing.
export const defaultProvider = 'openai-codex'

export async function providerModels(llm, provider) {
  const models = await llm.listModels(provider)
  return models.filter(m => !m.inputModalities || m.inputModalities.includes('text'))
    .map(({ id, name }) => ({ provider, id, name: name || id }))
}

export async function catalog(llm) {
  const providers = llm.listProviders()
  // Preserve the DSH registration order; one unavailable adapter shouldn't hide the rest.
  const groups = await Promise.all(providers.map(({ id }) => providerModels(llm, id).catch(() => [])))
  return groups.flat()
}
