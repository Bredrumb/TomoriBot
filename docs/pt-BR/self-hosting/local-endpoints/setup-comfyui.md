---
title: "Configuração: ComfyUI"
aiGenerated: false
sidebar:
  label: "ComfyUI"
  order: 3
---

O TomoriBot pode gerar imagens e vídeos através da sua própria instância do
[ComfyUI](https://github.com/comfyanonymous/ComfyUI). Ele controla o ComfyUI enviando
um fluxo de trabalho no formato de API com seu prompt e tamanho substituídos, e depois consulta
o endpoint `/history` do ComfyUI até que a saída esteja pronta.

Para criar ou editar
um fluxo de trabalho compatível com o TomoriBot (os marcadores `{TOMORI_*}`), use o
[README de fluxos de trabalho](https://github.com/Bredrumb/TomoriBot/tree/main/assets/comfyui-workflows)
no GitHub.

:::note[Nenhuma variável de ambiente necessária]
O ComfyUI é registrado por meio de comandos de barra do Discord e armazenado de forma criptografada no banco de dados.
Consulte a [central de endpoints locais](/self-hosting/local-endpoints/).
:::

## Requisitos de hardware

A geração de imagens e vídeos exige bastante da GPU: o custo mais pesado é a VRAM (a memória da sua placa de vídeo,
separada da RAM do sistema), determinada pelo checkpoint do modelo que seu fluxo de trabalho carrega.
Uma GPU NVIDIA é altamente recomendada. Os dois fluxos de trabalho que acompanham o TomoriBot
são modelos modernos e mais pesados que o SDXL:

| Fluxo de trabalho incluso | Modelo base | VRAM prática | Notas |
|---|---|---|---|
| Anima v1 (imagem) | Qwen-Image (~20B), fp8 | ~16 GB mínimo · 24 GB confortável | Codificador de texto + VAE adicionam ~8-10 GB de sobrecarga. Abaixo de 16 GB, use uma versão GGUF + `--lowvram`. |
| Loop WAN i2v (vídeo) | Wan 2.2 14B, fp8 + LoRAs LightX2V de 4 passos | ~16 GB viável · 24 GB+ confortável | Opção mais pesada, espere minutos por clipe. Descarregue o codificador de texto UMT5 na RAM (`t5_cpu`, requer 24 GB+ de RAM do sistema) em placas menores. |

Ambos os checkpoints inclusos já estão quantizados em fp8 para caber em placas de consumidor. Se você tiver menos
VRAM, troque a UNET por uma quantização menor e ative o `--lowvram` / descarregamento para CPU do ComfyUI. A difusão apenas
por CPU é impraticável (muitos minutos por imagem, ainda pior para vídeo) e pode ultrapassar a janela de consulta do TomoriBot,
de modo que uma GPU é efetivamente necessária para uso regular.

:::tip[Reduzindo ainda mais: escolha uma quantização GGUF]
Para reduzir ainda mais, baixe uma
versão GGUF do modelo no Hugging Face: o código em nomes como `Q4_K_M` / `Q5_K_M` indica a
quantidade de bits por peso, e 4 bits (Q4) ou 5 bits (Q5) costuma ser o ponto ideal com a maior parte da qualidade
por uma fração do tamanho de fp8/fp16. Carregar
UNETs GGUF no ComfyUI requer o nó personalizado [ComfyUI-GGUF](https://github.com/city96/ComfyUI-GGUF).
:::

## 1. Execute o ComfyUI com a API habilitada

Instale o ComfyUI de acordo com o [README dele](https://github.com/comfyanonymous/ComfyUI). Para um bot na mesma
máquina, ou um conector do Cloudflare Tunnel neste PC, mantenha-o em loopback:

```sh
python main.py --listen 127.0.0.1 --port 8188
```

Para o bot de produção hospedado separadamente, siga o [perfil do ComfyUI no guia do Cloudflare Tunnel](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/).
Ele fornece um endpoint HTTPS público enquanto o ComfyUI permanece em loopback. Use a URL do túnel dele ao
registrar abaixo; revise os [riscos conhecidos](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/#known-risks) do guia se você compartilhá-lo sem autenticação.

Para um bot no Docker ou em uma LAN confiável, vincular a `0.0.0.0` permite que o bot alcance a porta do host.
Restrinja o acesso com o firewall do host; qualquer pessoa que possa alcançar um ComfyUI sem autenticação pode enviar fluxos de trabalho.
Um TomoriBot fora de produção também precisa de `ALLOW_PRIVATE_NETWORK` para admitir o host e a porta do endpoint.
Confirme se a API local responde:

```sh
curl http://127.0.0.1:8188/system_stats
```

Se quiser testar, carregue os checkpoints do modelo esperados pelo fluxo de trabalho escolhido e faça uma geração manual na
interface web do ComfyUI para confirmar que tudo funciona de ponta a ponta antes de integrar ao TomoriBot.

## 2. Obtenha um fluxo de trabalho do TomoriBot

Baixe um fluxo de trabalho pronto para uso no formato de API. Exemplos podem ser encontrados no repositório em
[`assets/comfyui-workflows/`](https://github.com/Bredrumb/TomoriBot/tree/main/assets/comfyui-workflows):

| Fluxo de trabalho | Modos |
|----------|-------|
| Anima v1 (imagem) : `tomoribot-anima-v1-comfyui.json` | `txt2img`, `img2img`, `inpaint` |
| Loop WAN i2v (vídeo) : `tomoribot-wan-i2v-loop-video.json` | imagem para vídeo |

Eles estão no formato de API (o JSON exportado pelo ComfyUI via *Save (API Format)*), não no formato de
salvamento normal da interface. Se criar o seu próprio, ele deverá conter os marcadores `{TOMORI_*}` que o
TomoriBot substitui (prompt, largura/altura, seed, imagens de referência, etc.). Consulte o
[README de fluxos de trabalho](https://github.com/Bredrumb/TomoriBot/tree/main/assets/comfyui-workflows) e a
página `Endpoints Personalizados` sob `Provedores` em `/help`.

## 3. Registre-o no Discord

Execute `/providers` ou `/personal providers` e escolha `+ Adicionar Novo Endpoint Personalizado`.

| Campo | Valor para ComfyUI |
|-------|-------------------|
| `Rótulo do Endpoint` | Um nome de sua escolha, por exemplo `home-comfy` |
| `URL do Endpoint` | Use `http://127.0.0.1:8188` na mesma máquina ou a URL do seu túnel, por exemplo `https://engine.example.com`. Omita `/v1`. |
| `Compatibilidade de API` | `ComfyUI` |
| `Token de Autenticação` | Deixe em branco a menos que o gateway do seu endpoint exija uma chave de cliente |

Selecione a conexão salva e escolha `+ Adicionar Novo Modelo de Imagem` ou `+ Adicionar Novo Modelo de Vídeo`
de acordo com seu fluxo de trabalho. Insira o codinome exato do checkpoint e envie o `.json` do fluxo de
trabalho do Passo 2 em `Workflow ComfyUI`.

Para imagens, preencha `Finalidade ou descrição` para que a Tomori saiba quando escolher este fluxo de trabalho.
Por exemplo, descreva o Anima turbo como "Rascunhos rápidos de anime e edições de roupas" e o Anima detailed
como "Retratos de anime finalizados com rostos e mãos detalhados."

Para os fluxos de trabalho Anima, marque `Texto para imagem`, `Imagem de referência` e `Preenchimento (Inpaint)` em
`Capacidades de Imagem`. `Imagem de referência` é o que permite que a Tomori desenhe um usuário ou persona a partir de sua
referência de personagem.

Abra `/config` para uma conexão do servidor ou `/personal config` para a sua própria. Em `Modelos` >
`Trocar Modelos` > `Alterar modelos de imagem permitidos`, marque cada fluxo de trabalho que a Tomori pode escolher no chat.
Para testar um fluxo de trabalho específico, selecione o modelo dele em `/generate image`. Novos modelos de vídeo
são ativados automaticamente.

## Solução de problemas

- **Inacessível ao adicionar:** Para produção, verifique o túnel, a rota `/system_stats` e a chave de cliente se o seu gateway exigir uma.
  Para Docker ou uma LAN confiável, verifique o listener, o firewall, o endereço do host e a habilitação de rede privada do TomoriBot.
- **A geração nunca termina:** O TomoriBot consulta `/history` até que a saída apareça. Inicializações
  a frio e modelos grandes na CPU podem exceder a janela de consulta.
- **Prompt/tamanho ignorado ou tamanho de saída incorreto:** o fluxo de trabalho não possui os marcadores
  obrigatórios `{TOMORI_*}`, ou você fez upload de uma exportação no formato de interface em vez do formato de API.
- **Capacidade incorreta:** um fluxo de trabalho de `image` registrado sob `video` (ou vice-versa) não
  funcionará. Adicione-o novamente sob a capacidade correspondente.
