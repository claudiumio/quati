# Segurança

O Quati parte do código do opencode e herda o servidor e o modelo de ameaças dele, descrito abaixo.

**Achou uma falha?** Não abra uma issue pública. Use
[Report a vulnerability](https://github.com/claudiumio/quati/security/advisories/new) neste repositório.
Se a falha também existe no opencode, avise também a
[equipe dele](https://github.com/anomalyco/opencode/security/advisories/new).

O Quati é um projeto pequeno e em começo, sem prazo garantido de resposta.

## O que esperar

O Quati roda no seu computador e dá a um agente de IA ferramentas de verdade: comandos, arquivos e internet.

- **Não há isolamento.** O pedido de permissão serve para você acompanhar o que o agente faz. Não é uma barreira de
  segurança. Para isolar, rode o Quati num contêiner ou numa máquina virtual.
- **Abrir um projeto é confiar nele.** Um `quati.json` dentro da pasta pode afrouxar o que o Quati pergunta, e os
  servidores MCP dele começam a rodar quando você abre o projeto. Leia esse arquivo antes de abrir código de estranhos.
- **O servidor é local e tem senha.** O app fala com um servidor que escuta só neste computador, com uma senha criada na
  primeira vez. Se você abrir o servidor para a rede, a segurança do acesso fica por sua conta.
- **Chaves de API ficam no seu computador**, na pasta de dados do Quati. Uma chave achada numa variável de ambiente só é
  usada depois que você escolhe.
- **O pacote não é assinado.** Baixe só deste repositório.

## O que não conta como falha

| Caso | Por quê |
| --- | --- |
| Sair do pedido de permissão | Ele não é um isolamento |
| O que o provedor do modelo faz com os dados | Vale a política do provedor que você escolheu |
| Servidores MCP e plugins de terceiros | Você escolhe em quais confiar |
| Arquivos de configuração maliciosos | Quem edita a configuração já controla a conta |
