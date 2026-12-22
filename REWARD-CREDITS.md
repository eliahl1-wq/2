# Arenifi Credits vid uttag av belöningar

**Standardläget är avstängt.** Ingen produktionsmigrering, publicering eller betalning ingår i de lokala testerna.

## Vad som betalas ut

Den befintliga belöningsbokföringen fortsätter använda USD och SOL. Ett gratisspel är fortfarande en spelbiljett. Pengarna från biljetten omfattas när den befintliga startbelöningen är slutförd och upplåst. Upplåsta spelbelöningar, inklusive den ordinarie belöningen på 2 USD, och kampanjer i samma belöningsfält omfattas också. Pågående utmaningar och framsteg reserveras aldrig för uttag.

Vanliga spelvinster som hålls kvar på grund av Solanas minimisaldo ligger i `rentFallbackBalanceUsd`. De har en separat SOL-knapp i Credits-läget. Turneringsvinster, affiliateutbetalningar, vanliga SOL-uttag, insättningar och insatser använder sina befintliga flöden.

Mottagaren är den befintliga kontoplånboken `depositAddress`. Servern verifierar att kontots lagrade nyckel motsvarar adressen. Detta är en förvarad plånbok hos Arenifi. Profilens redigerbara adress används aldrig. Kontrollera att spelaren också kan se och använda sina token i den befintliga plånboksvyn före lansering. Varje växling använder en engångssignerare och en separat WSOL-adress. Reward Wallet betalar köpet, nätverksavgifterna och eventuell kontohyra. Ingen tokenreserv eller intern Credits-balans skapas.

## Serverinställningar

| Variabel | Värde eller funktion |
| --- | --- |
| REWARD_CREDIT_MODE | `off` som standard. `admin` tillåter ett separat adminreglage. `public` kräver uttryckligt godkännande. |
| AGAR_TOKEN_MINT | `4L2byeAV4hp8P1UZNgxTiKTQsFqsPFQk4eYp84rMEt2T` måste matcha den fastställda minten. |
| AGAR_TOKEN_DECIMALS | `6`. Servern kontrollerar även Token-2022, metadatautökningar och att minten saknar frysrättighet. |
| JUPITER_API_KEY | Giltig servernyckel med kapacitet för Jupiter Swap V2. Credits använder endast `https://api.jup.ag/swap/v2/build`. |
| REWARD_WALLET_ADDRESS och REWARD_WALLET_SECRET | Befintlig Reward Wallet och motsvarande hemliga nyckel i projektets hexformat. Separat från användarkonton. |
| SOLANA_RPC_URL | Primär Solana mainnet-RPC med transaktionshistorik, simulering, v0 och adressuppslag. |
| REWARD_CREDIT_FALLBACK_RPC_URL | Oberoende mainnet-RPC med full historik och annat värdnamn. Standard är `https://api.mainnet-beta.solana.com`. Använd en tillförlitlig leverantör för produktion. |
| REWARD_CREDIT_SLIPPAGE_BPS | Standard `50`, högst `200`. 100 baspunkter motsvarar 1 %. |
| REWARD_CREDIT_MAX_IMPACT_BPS | Standard `200`, högst `500`. Gränsen gäller både Jupiters prisuppgift och jämförelsen med en mindre offert. |
| REWARD_CREDIT_PRIORITY_LAMPORTS | Standard `10000`, högst `100000`. Lägg även budget för nätverksavgift och kontohyra. |
| MONGO_URI | Samma databas som servern. Kräver replikset eller shardat kluster med transaktionsstöd. |
| JWT_SECRET, WALLET_ENCRYPTION_KEY | Befintliga serverhemligheter. Behåll även tidigare nycklar som fortfarande behövs för kontoplånböcker. |
| ADMIN_USER_ID | Använd det befintliga verifierade administratörskontot. Projektets alternativa adminidentifiering använder ADMIN_USERNAME. |
| DEV_FREE_PLAY | Måste vara avstängt för skarpa Credits-uttag. |

Dela aldrig privata nycklar med frontend. Köp i butiken och kontots egna växlingar har separata inställningar. Ändra inte dessa för att testa Rewards.

## Lokala tester utan riktiga pengar

Använd Node 22.15 eller senare för HTTP-testets modulstöd. Kör först `npm ci` i respektive projekt om beroendena saknas. Kör följande från backend i PowerShell. De två integrationstesterna använder en lokal, tillfällig MongoDB-databas. Testverktyget laddar vid behov ned en MongoDB-binär.

```powershell
node --test reward-credit.test.js reward-claim-reconciliation.test.js permanent-rewards.test.js tournament-system.test.js
npm install --prefix ../frontend/.local --no-save --ignore-scripts mongodb-memory-server-core@12.1.0 playwright-core@1.66.1
$env:MONGO_MEMORY_MODULE='../../frontend/.local/node_modules/mongodb-memory-server-core/lib/index.js'
$env:MONGOMS_DOWNLOAD_DIR=(Resolve-Path ../frontend/.local).Path
node scripts/check-reward-credits.mjs
node scripts/check-reward-sol-isolation.mjs
```

Från frontend, starta `$env:VITE_API_URL='http://127.0.0.1:5342'` och därefter `npm run dev -- --host 127.0.0.1 --port 5341 --strictPort`. Kör följande i en annan terminal i frontend. Chrome-testet ersätter API-svaren lokalt.

```powershell
$env:PLAYWRIGHT_MODULE='../.local/node_modules/playwright-core/index.mjs'
$env:CHROME_EXECUTABLE='C:/Program Files/Google/Chrome/Application/chrome.exe'
node scripts/reward-credits-browser-check.mjs
npm run build
npm run test:search
```

## Adminprov efter godkännande

1. Kontrollera databasens måladress och ta en säkerhetskopia. Kör `node scripts/migrate-reward-credits.mjs` i backend med avsedd `MONGO_URI`. En lista med saknade index ger returvärde 1. Granska den, kör `node scripts/migrate-reward-credits.mjs --apply`, kör sedan kontrollen igen. Migreringen skapar saknade index. Inga saldon återställs och historiska poster får behålla sitt tidigare format.
2. Förbered en avskild miljö med rätt serverinställningar, tillräcklig SOL i Reward Wallet och en legitim upplåst belöning på administratörens konto. Kör samma nya version på alla servrar med `REWARD_CREDIT_MODE=off`. Avsluta tidigare versioner innan Credits-uttag tillåts. Äldre servrar saknar kontroll av tokenleveransen.
3. Sätt `REWARD_CREDIT_MODE=admin` och starta om samtliga instanser. Kontrollera det sparade reglaget under **Admin → Rewards → Arenifi Credits**. Välj **Enable real payouts for admins only**. Vanliga användare fortsätter med sin tidigare SOL-hantering i detta läge. Ladda om Rewards på administratörskontot.
4. Kontrollera belopp, offert, minimiutfall, avgifter och hela adressen. Avbryt först och verifiera att belöningen är oförändrad. **Confirm claim gör ett riktigt köp på mainnet.** Bekräfta först när det är godkänt att använda riktiga medel. Prova helst första uttaget med en mottagare som saknar tokenkonto.
5. Kontrollera i Solscan och adminpanelen att samma signatur visar köpet och leveransen, att rätt tokenkonto ökade med det rapporterade antalet och att samma belöning bara bokfördes en gång. Kontrollera kontots SOL-saldo, de kvarhållna vinsterna och turneringssaldot. Verifiera även ett senare uttag med befintligt tokenkonto. Vid fel, avbryt lanseringen och undersök statusen.
6. Stäng adminreglaget efter provet. **Först efter uttryckligt godkännande av offentlig aktivering**, sätt `REWARD_CREDIT_MODE=public` på samtliga uppdaterade instanser och starta om dem samordnat medan uttag är pausade. Kontrollera därefter ett vanligt konto med tidigare upplåsta belöningar. Adminreglaget kan aldrig aktivera publik utbetalning.

## Drift och återställning

- Estimat uppdateras normalt var 25:e sekund. En signerad förhandsvisning gäller i högst 45 sekunder. Ett nytt köp kräver en ny exekverbar offert, korrekt mint, aktuell SOL-kurs, en godkänd simulering och minst det tidigare visade minimiutfallet. En för stor prisrörelse kräver en ny bekräftelse. Växlingsavgifter ingår i utfallet. Uppgift om enskilda poolavgifter kan saknas.
- Systemet accepterar endast kontrollerade Jupiter V2-rutter som ryms i en atomär transaktion. Pump.fun-konton som behövs under köpet öppnas och stängs i transaktionen. En inkompatibel rutt, låg likviditet, otillräcklig SOL eller för gammal offert stoppar uttaget. Kontrollera även API-kvoter. En uppskattning per belopp kräver två offertanrop.
- Den befintliga RewardClaim-posten och reservationen sparas tillsammans med signaturen före sändning. Efter avbrott fortsätter servern verifiera den sparade signaturen även i läget `off`. Ett slutgiltigt kedjefel återför reservationen. En osynlig signatur frigörs först efter utgång, historikkontroll hos två oberoende RPC-leverantörer och kontroll av engångssigneraren. Ett överföringsfel i samma transaktion återställer även köpet.
- Om en verifiering förblir osäker ligger reservationen kvar. Kontrollera båda RPC-leverantörerna, signaturen och tokenkontots saldoförändring. Återställ tillgången till verifierbar historik och låt avstämningen fortsätta. Skapa aldrig ett nytt köp, en manuell utbetalning eller en manuell balansåterställning för samma uttag. En oväntad avvikelse i ett slutgiltigt kvitto kräver manuell utredning.
- Vid driftstopp, pausa först nya uttag. Behåll den nya serverversionen för avstämning. Läget `off` återställer det tidigare SOL-flödet för nya uttag, så byt endast dit om det är avsikten. Rulla aldrig tillbaka till gammal kod med utestående Credits-transaktioner.

Teknisk referens finns i [Jupiter Build](https://developers.jup.ag/docs/swap/build), [Solanas transaktionsmodell](https://solana.com/docs/core/transactions) och [Solanas getTransaction](https://solana.com/docs/rpc/http/gettransaction).
