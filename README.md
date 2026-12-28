# Sequencer Run Monitor

Laat zien welk capillair van je sequencer achteruitgaat. Het programma leest signaal en ruis uit de `.ab1`-bestanden van een reeks runs, zet ze per capillair op een rij en wijst capillairen aan die afwijken van de rest.

Het rekent met gewone statistiek, zonder AI. Je bestanden blijven op je eigen computer.

*English: shows signal and noise per capillary over time from Sanger `.ab1` files and points out capillaries that fail, weaken or get noisy. Runs offline in your browser; use the English button at the bottom left.*

<!-- screenshots:start -->
<img src="docs/screenshots/overview.png" alt="Sequencer Run Monitor met het verzonnen voorbeeld: twee capillairen die opvallen en een overzicht per run" width="1200">

<img src="docs/screenshots/report.png" alt="Maandrapport van het verzonnen voorbeeld, met de capillairen die opvallen en de cijfers naast die van de vorige maand" width="1200">
<!-- screenshots:end -->

## Gebruiken

1. Download `Sequencer-Run-Monitor.html` bij [Releases](../../releases/latest), of maak het bestand zelf met `node build.js`.
2. Dubbelklik op het bestand. Het opent in je browser en werkt ook zonder internet (Windows, Mac en Linux).
3. Sleep een map met meerdere runs van hetzelfde apparaat in het venster.

Installeren is niet nodig. Heb je nog geen eigen bestanden? Open dan het voorbeeld op het startscherm.

## Wat het kan

- Alle capillairen en runs in één kaart, op signaal/ruis, signaal, ruis of aantal basen met Q20 of hoger
- Per capillair de grafieken van signaal, ruis en Q20-basen, naast de rest van de run
- Capillairen aanwijzen die vaak mislukken, zwakker worden, een zwak signaal of veel ruis hebben
- Een maandrapport maken met de cijfers van de maand, het verschil met de vorige maand en de capillairen die opvallen, om af te drukken of als PDF op te slaan
- Melden dat het signaal van het hele apparaat daalt of de ruis stijgt
- Meerdere apparaten uit elkaar houden
- Alleen runs vanaf de laatste arraywissel tellen, en lege wells op naam overslaan
- Metingen opslaan als CSV en later samen met nieuwe runs weer openen

## Maandrapport

De knop *Maandrapport* maakt voor elke maand met geopende runs vanzelf een rapport. Het begint met de laatste maand die voorbij is. Kies *Afdrukken of opslaan als PDF* om het te bewaren.

- Het oordeel telt alleen runs tot en met het einde van die maand. Wat daarna gebeurt, verandert een ouder rapport dus niet.
- Andere instellingen, zoals de datum van de laatste arraywissel, veranderen oude rapporten wel. Sla het rapport daarom elke maand op.
- Medianen in het rapport tellen alleen reads die lukten.
- Het rapport bevat geen samplenamen. De namen van mislukte runs en het apparaat staan er wel in.
- Het programma draait niet op de achtergrond: open eerst de nieuwe runs, samen met het CSV-bestand van eerdere maanden.

## Internet en updates

Het gedownloade programma kijkt hoogstens één keer per dag bij GitHub of er een nieuwe versie is. Met *Bijwerken* vervang je in Chrome en Edge het programmabestand zelf; andere browsers slaan de nieuwe versie op als download. Zoeken kan ook met de hand, en automatisch zoeken kan uit, bij *Uitleg*.

Zodra je een bestand opent, blokkeert de browser elke verbinding tot je op *Leegmaken* klikt. Er gaat dus niets over je samples mee. Zonder internet werkt alles gewoon door.

## Hoe het oordeel tot stand komt

Elke read wordt vergeleken met de andere capillairen in dezelfde run. Wat een hele run gemeen heeft (chemie, polymeer, injectie) valt daardoor weg.

| Oordeel | Regel |
| --- | --- |
| Mislukt vaak | Minstens 3 mislukte reads bij de laatste 10, en meer dan toeval kan verklaren |
| Signaal daalt | Gestage daling tot de helft of minder over minstens 10 reads (Mann-Kendall en Theil-Sen, hoogstens de laatste 30 reads) |
| Zwak signaal | Bij driekwart van de laatste 8 reads minder dan de helft van de andere capillairen |
| Veel ruis | Bij driekwart van de laatste 8 reads meer dan 1,5 keer de ruis van de andere capillairen |

Een read is mislukt als signaal/ruis onder 25 ligt en minder dan 100 basen Q20 halen. Runs waarin de meeste reads mislukten, tellen niet mee.

De grens van 25 komt uit de handleiding van Applied Biosystems [1]: basecalling kan lukken tot ongeveer 25, en goede data zit meestal boven 100. Die is in te stellen. De tweede voorwaarde is toegevoegd omdat openbare testbestanden met signaal/ruis 10 nog ruim 600 goede basen hadden. De andere grenzen zijn eigen keuzes, getest met gesimuleerde apparaten.

## Waar je op moet letten

- Een oordeel is een reden om te controleren, geen bewijs. Een sequencing standard helpt om een probleem met het apparaat te onderscheiden van een probleem met de chemie [1]. Bij herhaald falen van hetzelfde capillair adviseert de handleiding om de hele array te vervangen [1].
- Wells die elke run hetzelfde slechte sample of niets bevatten, lijken op een slecht capillair.
- Vergelijken kan pas met minstens 3 capillairen per run, en een oordeel met minstens 5 vergelijkbare reads per capillair. Alleen vaak mislukken kan eerder opvallen.
- Signaal en ruis zijn de waarden die de software van het apparaat opslaat (`S/N%` en `NOIS`) [2, 3]. Ruis is er alleen bij de KB Basecaller [3].
- Vergelijk geen runs met een andere basecaller of injectietijd.
- `.fsa`- en `.hid`-bestanden werken niet: daarin staan deze waarden niet.
- Het lezen is getest met openbare bestanden van een 310, een 3130 en meerdere 3730xl's. Een SeqStudio is nog niet getest. Er is ook nog niet getest met een echte reeks runs waarvan bekend is dat een capillair stuk was.
- Het CSV-bestand bevat sample- en bestandsnamen.

## Voor ontwikkelaars

Er zijn geen dependencies. `monitor.js` leest de bestanden en rekent, `app.js` is de interface, `text.js` bevat de teksten en `example.js` het verzonnen voorbeeld. `kit.js` en `kit-text.js` (updater, taal, opslag) komen ongewijzigd uit [tool-starter](https://github.com/svgbml/tool-starter); verander ze daar.

```
node --test       # tests, met zelfgemaakte bestanden en runs
node build.js     # maakt dist/Sequencer-Run-Monitor.html
```

Nieuwe versie uitbrengen: verhoog `version` in `tool.js` en start bij *Actions* de workflow *Release*. Die maakt de release en zet het programma op de branch `program`, waar de updater kijkt.

## Bronnen

1. Applied Biosystems, [DNA Sequencing by Capillary Electrophoresis Chemistry Guide](https://genomics.nd.edu/assets/324286/troubleshootingdna_sequencing_by_capillary_electrophoresis_chemistry_guide_pn_4305080_.pdf) (4305080), p. 194-209
2. Applied Biosystems, [ABIF File Format Specification](https://kodomo.fbb.msu.ru/~lewis/terms/term3/pr6/ABIF_File_Format.pdf) (2006)
3. [Bio::Trace::ABIF](https://metacpan.org/pod/Bio::Trace::ABIF)
