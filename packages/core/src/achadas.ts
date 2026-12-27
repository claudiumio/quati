// Credenciais que já estavam no computador (variáveis de ambiente). O Quati oferece a chave que achou, e só usa depois
// que a pessoa escolhe: a escolha fica salva como uma conexão `env:NOME`. Quem roda sem tela, como em CI, liga tudo de
// uma vez com QUATI_USAR_CREDENCIAIS_DO_AMBIENTE=1.
export * as Achadas from "./achadas.js"

const prefixo = "env:"
const liberadas = new Set<string>()

export const todas = () => /^(1|true)$/i.test(process.env.QUATI_USAR_CREDENCIAIS_DO_AMBIENTE ?? "")

export const metodo = (nome: string) => `${prefixo}${nome}`

/** O nome da variável que uma conexão salva libera, se ela for desse tipo. */
export const nomeDe = (metodoID: string) => (metodoID.startsWith(prefixo) ? metodoID.slice(prefixo.length) : undefined)

/** Troca, por integração, o que a pessoa liberou. */
const porIntegracao = new Map<string, readonly string[]>()
export const libera = (integracao: string, nomes: readonly string[]) => {
  porIntegracao.set(integracao, nomes)
  liberadas.clear()
  for (const lista of porIntegracao.values()) for (const nome of lista) liberadas.add(nome)
}

/** O valor de uma variável com credencial, ou nada enquanto a pessoa não liberou. */
export const ler = (nome: string) => (todas() || liberadas.has(nome) ? process.env[nome] || undefined : undefined)
