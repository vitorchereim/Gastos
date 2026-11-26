# Gastos

PWA de controle de gastos pessoais, em português, para instalar no iPhone e no Windows.
Os dados ficam no seu OneDrive, criptografados com uma senha mestra que só você conhece.

Não há etapa de build: são arquivos HTML, CSS e JavaScript prontos para o GitHub Pages.

## 1. Registrar o aplicativo na Microsoft (uma vez)

O login precisa de um "ID do aplicativo" (clientId). Ele é gratuito.

1. Acesse o [Microsoft Entra admin center](https://entra.microsoft.com) e vá em **Registros de aplicativo → Novo registro**.
   Se o portal pedir um diretório (tenant), crie uma conta gratuita do Azure com a sua conta Microsoft; o registro não tem custo.
2. **Nome:** `Gastos` (este será o nome da pasta do app no OneDrive).
3. **Tipos de conta com suporte:** *Somente contas pessoais da Microsoft*.
4. Deixe o URI de redirecionamento em branco e clique em **Registrar**.
5. Em **Autenticação → Adicionar uma plataforma → Aplicativo de página única (SPA)**, adicione os endereços exatos de onde o app vai abrir:
   - `https://SEU_USUARIO.github.io/NOME_DO_REPOSITORIO/` (com a barra no final)
   - `http://localhost:8080/` (para testar no computador)
   Não marque as opções de fluxo implícito.
6. Em **Permissões de API → Adicionar uma permissão → Microsoft Graph → Permissões delegadas**, adicione `Files.ReadWrite.AppFolder` e `offline_access`.
7. Na página **Visão geral**, copie o **ID do aplicativo (cliente)**.

Não é preciso criar segredo de cliente.

## 2. Configurar o `config.js`

Abra `config.js` e cole o ID copiado:

```js
export const CONFIG = {
  clientId: "00000000-0000-0000-0000-000000000000",
  redirectUri: window.location.origin + window.location.pathname
};
```

Enquanto o `clientId` não for preenchido, o app funciona só no aparelho, sem sincronizar.

## 3. Publicar no GitHub Pages

1. Crie um repositório no GitHub e envie todos os arquivos desta pasta para a raiz dele.
2. No repositório: **Settings → Pages → Build and deployment → Deploy from a branch**, escolha `main` e a pasta `/ (root)`.
3. Aguarde um ou dois minutos e abra `https://SEU_USUARIO.github.io/NOME_DO_REPOSITORIO/`.

O `clientId` não é segredo: pode ficar em repositório público. Os seus gastos nunca vão para o GitHub.

Ao publicar uma versão nova, aumente o número em `const CACHE = 'gastos-v1'` no `service-worker.js`.
O app atualiza na segunda abertura depois da publicação.

## 4. Instalar

- **iPhone:** abra o endereço no Safari → Compartilhar → **Adicionar à Tela de Início**.
- **Windows:** abra no Chrome ou Edge → ícone de instalar na barra de endereço → **Instalar app**.

Na primeira vez: entre com a conta Microsoft e crie a senha mestra. No segundo aparelho, entre com a mesma conta e digite a mesma senha.

## 5. Testar no computador

Módulos JavaScript não abrem com duplo clique no arquivo; é preciso um servidor local:

```bash
cd pasta-do-projeto
python -m http.server 8080
```

Abra `http://localhost:8080/`. Os testes do interpretador de frases ficam em `http://localhost:8080/parser.test.html`.

## 6. Atalho da Siri (caixa de entrada)

O app lê o arquivo `entrada.txt` da pasta dele no OneDrive (`Aplicativos/Gastos/` ou `Apps/Gastos/`, criada na primeira sincronização).
Cada linha vira um ou mais gastos:

```
2026-11-25T17:30:00-03:00|30 na farmácia no cartão da mãe
```

No app Atalhos do iPhone, crie um atalho chamado, por exemplo, "Anotar gasto":

1. **Ditar texto** (idioma: português).
2. **Data atual** → **Formatar data** com formato **ISO 8601** e a opção de incluir a hora.
3. **Texto:** `[Data formatada]|[Texto ditado]`.
4. **Anexar ao arquivo de texto:** arquivo `entrada.txt` na pasta do app no OneDrive, com a opção **Criar nova linha**.

Depois é só dizer "E aí Siri, anotar gasto". Ao abrir o app, os gastos são importados, aparece o aviso "N gastos importados da Siri" (com Ver e Desfazer) e o arquivo é esvaziado.

Antes de depender disso, teste o passo 4: dependendo da versão do iOS, a ação de anexar pode não aceitar pastas do OneDrive. O `entrada.txt` fica sem criptografia até o app importar.

## Como falar ou digitar um gasto

| Você escreve | O app entende |
|---|---|
| `45 no almoço` | R$ 45,00 · Alimentação · forma padrão · hoje |
| `45 no almoço e 12 no uber no cartão do pai` | dois gastos, ambos no cartão do pai |
| `45 e 90 na padaria` | R$ 45,90 |
| `quarenta e cinco no almoço`, `mil e duzentos de aluguel` | números por extenso |
| `30 farmácia da mãe ontem`, `dia 20`, `sexta` | origem e data |
| `300 tênis em 3x no crédito` | 3 parcelas de R$ 100,00 (o valor dito é o total) |

A forma de pagamento ou a data ditas só no fim valem para todos os gastos da frase.
Se você corrigir a categoria de um gasto, o app lembra da descrição nas próximas vezes.

## Segurança e sincronização

- A senha mestra gera a chave (PBKDF2-SHA-256, 310.000 iterações) que criptografa tudo com AES-GCM 256 antes de sair do aparelho. Ela nunca é salva nem enviada.
- **Se esquecer a senha, os dados não podem ser recuperados.** A única saída é recomeçar do zero.
- "Lembrar neste dispositivo" guarda a chave (não exportável) no navegador, para não pedir a senha a cada abertura.
- O app funciona offline com a cópia local e sincroniza ao abrir, ao salvar e ao voltar a ficar online. Se dois aparelhos editarem ao mesmo tempo, os lançamentos são mesclados; para o mesmo lançamento, vale a edição mais recente.
- A Microsoft limita a sessão de apps deste tipo a cerca de 24 horas. Quando expirar, o indicador mostra "Entrar para sincronizar"; os dados locais continuam disponíveis.
- Exportar CSV e Backup JSON geram arquivos sem criptografia.

## Arquivos

| Arquivo | Função |
|---|---|
| `index.html`, `styles.css` | Estrutura e visual |
| `app.js` | Telas, lançamento, configurações, senha mestra e sincronização |
| `js/parser.js` | Interpretação das frases |
| `js/cripto.js` | Criptografia (Web Crypto) |
| `js/banco.js` | Cópia local (IndexedDB) |
| `js/modelo.js` | Dados padrão, mesclagem entre aparelhos, contas fixas |
| `js/nuvem.js` | Login Microsoft (MSAL.js) e OneDrive (Microsoft Graph) |
| `js/util.js` | Datas, dinheiro e texto |
| `config.js` | ID do aplicativo |
| `service-worker.js`, `manifest.json`, `icons/` | Instalação e uso offline |
| `vendor/` | MSAL.js 2.38.4 e Chart.js 4.4.1, incluídos na pasta para o app abrir offline |
| `parser.test.html` | Testes do interpretador |
