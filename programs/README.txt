BRINKCOIN (BRK) — MINER, WALLET, POOL AND NODE
==============================================

Nothing to install. The folder holds two programs:

  brinkcoin          mines with your graphics card, and does everything else
  brinkcoin-wallet   your wallet, in a real window: balance, send, receive,
                     activity, contacts, Brink AI and backups

and two shortcuts to mine straight to your own address:

  mine-pool.bat / mine-pool.sh    mines in the pool
  mine-solo.bat / mine-solo.sh    mines alone

THE EASY WAY
  Miner:  double-click brinkcoin. A menu opens and stays open: type the
          number of what you want (1 to mine in the pool), then Enter.
  Wallet: double-click brinkcoin-wallet. The wallet opens in your browser,
          as a page that only this computer can see. Keep the small black
          window open while you use it; closing it closes the wallet.
          (brinkcoin-wallet --text  opens the old text menu instead.)
          While it is open, the wallet is also a node (see below).

MINING TO YOUR OWN ADDRESS WITH A .BAT FILE (WINDOWS)
  1. Right-click mine-pool.bat and choose Edit: it opens in Notepad.
  2. Replace PUT-YOUR-BRK-ADDRESS-HERE with your address. It starts with
     BRK; the wallet shows it under Receive.
  3. Save, then double-click mine-pool.bat. Use mine-solo.bat to mine alone.
  The coins go to that address, whichever computer the miner runs on: copy
  the folder to every computer that should mine for you.
  On Linux, edit mine-pool.sh the same way, then run  ./mine-pool.sh

On Linux a double-click opens no window: open a terminal in the folder, run
  chmod +x brinkcoin brinkcoin-wallet *.sh      (once)
then  ./brinkcoin  or  ./brinkcoin-wallet

Windows may show "Windows protected your PC" the first time, because the
program is not signed: click "More info", then "Run anyway".


BEFORE YOU START
----------------
VERSION 17: MINER COMMAND AND DEVICE STATISTICS
  brinkcoin.exe --algorithm brinkhash --pool https://mybrinkcoin.com/api/public/pool --wallet YOUR-BRK-ADDRESS --worker rig-1
  You can also keep the old "brinkcoin mine ..." commands. Only BrinkHash is
  supported. Edit ADDRESS, WORKER, POOL, POWER and CARD in mine-pool.bat/.sh.
  Worker is a local label; the pool still groups payments by BRK address.
  Device #0 shows real current and session-average speed, accepted/refused
  share counts, weighted work, pool blocks and elapsed time. One card at a
  time. Temperature, fan speed and hardware wattage are not measured.
  S shows/hides the statistics on the live screen; in --plain it prints them.

MINER FEATURES
  Speed test:  brinkcoin benchmark   (or B in the menu). It measures your card
               for 15 seconds and estimates the BRK a day, solo and in the pool.
               Nothing is mined and nothing is sent.
  Live screen: an estimate of the BRK a day at your speed, and in the pool what
               the pool owes you before the next payout. These are averages
               from today's network speed, not promises.
  Keys:        S shows statistics. P pauses or resumes, + and - change the card's power by 10%,
               Q stops and shows a summary of the session.
  Refusals:    when the pool refuses a share, the screen says why.
  Recovery:    a card that stops answering is restarted by the miner itself.

VERSION 14: GRAPHICS CARD SETTINGS
  --power 60   the card works 60% of the time (10 to 100): cooler, quieter, slower.
  --card eco   use the integrated or most economical card; --card fast (default)
               uses the most powerful one.
  In mine-pool.bat / mine-solo.bat (or .sh), edit the POWER and CARD lines.
  The menu asks for the power before it starts mining.
  One card mines at a time; several cards at once are not supported yet.

VERSION 12: BRINKHASH STRATUM (OPT-IN)
  The existing HTTP pool and solo modes are unchanged.
  Start a gateway on this computer:
    brinkcoin stratum
  Connect your miner:
    brinkcoin mine --wallet main --stratum stratum+tcp://127.0.0.1:3333
  For other computers: --bind YOUR-LAN-IP. Never expose plain TCP to the internet.
  TLS: brinkcoin stratum --tls-key private-key.pem --tls-cert certificate.pem
  VERSION 13: a public server is a separate program, brinkcoin-stratum, in the
  "Stratum server kit" on the Download page. It holds no wallet and no wallet key.
  Its STRATUM-DEPLOY.md is the step-by-step procedure. Not deployed by the website.
  See STRATUM.md for the BrinkHash extension. Bitcoin-only Stratum miners cannot
  mine BrinkHash. The gateway forwards to the existing online pool, which verifies
  shares, submits blocks and handles payouts; it has no private wallet key.

The programs talk to the online node of the Brinkcoin site. If the site is
not reachable they say so, stay open, and keep trying.


1. YOUR WALLET
--------------
The first time you mine or open the wallet, a wallet named "main" is created.
Your secret key is kept in the  brinkcoin-data  folder next to the program.
Keep a copy of that folder: without it, your coins are lost.
Never give the file  wallets.json  to anyone.

THE BLOCKCHAIN ON YOUR COMPUTER
Both programs keep a verified copy of the chain in brinkcoin-data/chain.jsonl.
  - The first time, the whole chain is downloaded from the site's node and
    every block is checked.
  - The copy stays on your disk. The next time you open a program it starts
    from that copy and only fetches the blocks it is missing.
  - While the miner or the wallet is open, it looks for new blocks every
    10 seconds. Both programs share the same copy: when both are open, one
    downloads and the other reads the same file.

THE WALLET IS ALSO A NODE
While brinkcoin-wallet is open it checks every block itself, keeps the whole
chain on your computer and answers other Brinkcoin programs on port 8333,
like the site's node does. Its Node screen shows the addresses:
  - http://127.0.0.1:8333 for programs on the same computer;
  - an address starting with your network number for your other computers.
To make a miner or another wallet use your node, add  --node  and that
address, for example:
  brinkcoin mine --wallet main --node http://127.0.0.1:8333
Blocks and transfers sent to your node are checked there, then passed on to
the site's node and to the other nodes yours knows.
  - If the site cannot be reached, your node carries on by itself: it keeps
    the blocks a miner hands it and the transfers it receives, and hands
    them to the site once it is back.
  - Between two different chains, your node keeps the one that holds the
    most mining work; it never drops blocks just because another node says
    so. While the site answers, its choice still wins a tie.
  - To exchange blocks directly with another open wallet, add its address
    on the Node screen ("Add node"), or at launch:
      brinkcoin-wallet --peer http://192.168.1.20:8333
  - "Test my node" on the Node screen checks that the node answers, that it
    holds the same latest block as the site, and what the other nodes say.
Windows may ask whether the program may use the network: answer yes to let
your other computers reach the node. Your keys never leave the wallet.
  brinkcoin-wallet --no-node          opens the wallet without the node
  brinkcoin-wallet --node-port 9000   uses another port

brinkcoin-wallet works out your balance from that copy.
It also tells you when coins arrive, shows how many confirmations each
transfer has, keeps contacts (send to a name instead of an address), sends
everything in one go, shows the fee before you confirm, exports your
activity and writes a backup file of your keys (Wallets and backup).


2. MINING WITH YOUR GRAPHICS CARD
---------------------------------
In the menu:  1 = mine in the Brinkcoin pool,  2 = mine solo.

  Pool: every miner's work is counted. When the pool finds a block, the
        reward is shared in proportion to the work done (the pool keeps 2%).
        Smaller payouts, but they come often.
        The ONLINE pool charges 2% in total. Rounding remainders stay in
        the pool wallet. Miners' payout fees are unchanged.
  Solo: you keep the whole reward of every block you find yourself.

  Pool link (already built into the miner; use it in any other mining program):
  https://mybrinkcoin.com/api/public/pool

The program uses your graphics card (Nvidia, AMD or Intel) when your drivers
are up to date. The title of its live screen tells you what it uses:
  "graphics card"                             -> all good
  "processor"                                 -> update your card's drivers
The live screen stays in place and refreshes every second: your speed with
its recent curve, the shares the pool accepted, the blocks found and your
balance, with what you earned since the program started. Add --plain to get
a plain scrolling log instead (one line every 10 seconds).
A fast card sends harder shares that count for more: fewer messages, same pay.
To stop: close the window, or Ctrl + C.


3. COMMANDS (for a terminal)
----------------------------
On Windows commands start with  brinkcoin , on Linux with  ./brinkcoin

  brinkcoin mine --wallet main --pool        mine in the online pool
  brinkcoin mine --wallet main               mine solo
  brinkcoin mine --wallet main --cpu         force the processor
  brinkcoin mine --wallet main --pool --plain   scrolling log, no live screen

  brinkcoin wallet new main
  brinkcoin wallet list
  brinkcoin wallet balance main
  brinkcoin wallet history main
  brinkcoin wallet send main BRKrecipient-address 25
  brinkcoin wallet show main                 shows the address and secret key
  brinkcoin wallet import name secret-key    reopens an existing wallet

The last number of "send" is the amount. Every transfer costs a fee of 1 BRK
on top of the amount; it goes to the miner who confirms the transfer. Only
transfers to or from Brink AI (your AI credit, section 7) are free. A transfer is
confirmed in the next block, about a minute later.


4. RUNNING YOUR OWN POOL (optional)
-----------------------------------
On the computer that hosts the pool:
  brinkcoin pool --fee 2

It creates its "pool" wallet, listens on port 8444 and keeps 2% of each
reward. A miner is paid once the pool owes them 100 BRK, in one transfer,
minus the 1 BRK transfer fee. Each miner then runs:
  brinkcoin mine --wallet main --pool http://pool-address:8444


5. RUNNING YOUR OWN NODE (optional)
-----------------------------------
  brinkcoin node --peer https://site-address/api/public

Your computer then keeps and checks its own copy of the chain (port 8333).
The other programs can talk to it with  --node http://127.0.0.1:8333


6. CONNECTING AN EXCHANGE OR A SHOP (optional)
----------------------------------------------
  brinkcoin rpc --port 8332

The program then answers the usual Bitcoin-style wallet commands (JSON-RPC)
on http://127.0.0.1:8332 : getblockcount, getbestblockhash, getblockhash,
getblock, getblockchaininfo, validateaddress, getnewaddress, getbalance,
getreceivedbyaddress, listtransactions, listsinceblock, gettransaction,
sendtoaddress, help. It keeps its own verified copy of the chain on disk,
fetches only the new blocks and stays in sync every 10 seconds.
The user name and password are written in brinkcoin-data/rpc.json the first
time (or choose them with --rpcuser and --rpcpassword).
Amounts are whole BRK. Each address has its own balance; a payment leaves
from the fullest address that covers it, plus the 1 BRK fee for the miner.


7. BRINK AI: AN ASSISTANT PAID IN BRK
-------------------------------------
In the wallet window, open Brink AI. In the miner's menu, type A.
The program shows your AI credit. Move some BRK to
it (a transfer with no fee, confirmed in the next block), then type your
questions: Brink AI remembers the conversation. An answer from the site's
model costs 10 BRK; an answer from a miner's graphics card costs 5 BRK
(type "miners" to switch, "site" to switch back). Other words: "credit" adds
credit, "new" starts a new conversation, "save" writes it to a file.
Your question is signed with your wallet's key, so nobody else can spend
your credit. If no answer comes back, nothing is charged. A question sent to
the miners is read by the miner who answers it.

Brink AI is also on every page of https://mybrinkcoin.com: the page shows an
address; send BRK to it from your wallet and they become AI credit there.

  brinkcoin ai main                          shows your AI credit
  brinkcoin ai main topup 100                moves 100 BRK to your AI credit
  brinkcoin ai main ask "your question"      one answer (add --miners for a miner's card)


8. LEND YOUR GRAPHICS CARD TO BRINK AI AND EARN BRK
---------------------------------------------------
Your card can answer other people's Brink AI questions with an AI model
that runs on it. You earn 4 BRK per answer, sent to your wallet on the
blockchain each time 20 BRK are owed.

  1. Install Ollama (https://ollama.com), a free program that runs AI
     models on your graphics card.
  2. Download a model, in a terminal:  ollama pull llama3.2
  3. In the Brinkcoin menu, type G. Leave the window open.

  brinkcoin lend main                        lends the card with the first model found
  brinkcoin lend main --model llama3.2       chooses the model

Mining and lending both use the graphics card: doing both at once slows
each of them down.


THE RULES OF BRK
----------------
  - proof of work: BrinkHash, Brinkcoin's own algorithm. Every hash
    multiplies two 16 x 16 matrices, the arithmetic AI models run on, so
    graphics cards mine it and machines built for Bitcoin cannot
  - one block aimed for every 60 seconds; difficulty adjusts by itself
  - the first block pays 998 BRK; the reward halves every 525,600 blocks
    (about one year): 499 BRK at block 525,600, 249 at block 1,051,200
  - 2,100,000,000 BRK is an upper limit, not an issuance target; this
    schedule creates fewer coins. Rewards round down to whole BRK
  - a transfer costs 1 BRK on top of the amount, paid to the miner of the
    block; transfers to or from Brink AI are free. The network requires
    this from block 300; this version already pays it
  - no coins created in advance

Brinkcoin is an experimental project: BRK is not listed anywhere yet and has
no value in euros or dollars.
