# UDHËZUESI TEKNIK I ZBATIMIT TË KODIT

Zbato specifikimet e `plan.md` mbi skedarët e autorizuar pa përdorur asnjë placeholder apo kod të cunguar.

## 1. FORMATI PRIMAR (`### FILE:`)
Për skedarë të rinj ose nën 8 KB, kthe një seksion të qartë me bllok kodi:

### FILE: rruga/relative/skedari.ext
```language
përmbajtja e plotë e skedarit
```

## 2. MODIFIKIME TË SHËNJESTRUARA (`SEARCH / REPLACE`)
Për modifikime mbi 8 KB pa numra rreshtash, përdor blloqe unike `SEARCH / REPLACE` brenda seksionit `### FILE:`:

### FILE: rruga/relative/skedari.ext
```language
<<<<<<< SEARCH
kontekst unik (pa numra rreshtash)
kodi që zëvendësohet
=======
kontekst unik (pa numra rreshtash)
kodi i zbatuar
>>>>>>> REPLACE
```

*(Formati `diff --git` pranohet kur konteksti i rreshtave dihet saktësisht).*

## 3. KUFIZIMET INXHINIERIKE
- **Vetëm skedarë të autorizuar:** Zbato strikt vetëm skedarët e specifikuar në fund të kërkesës (ose në `plan.md` nëse nuk jepet listë në fund).
- **Kontekst minimal (3–5 rreshta):** Përfshi vetëm 3 deri në 5 rreshta kontekst unik sipër dhe poshtë ndryshimit në `SEARCH / REPLACE` dhe `diff --git`.
- **Renditje kronologjike:** Rendit blloqet e ndryshimeve sipas radhës së rreshtave nga fillimi në fund dhe bashko ndryshimet e afërta në një bllok të vetëm.
- **Zero Placeholders / Stubs:** Ndalohen rreptësisht komentet si `// ... rest of code` ose `// TODO: implement`.
- **Ruaj 100% backward compatibility:** Mos fshi metoda, eksporte ose signatura jashtë qëllimit të planit.
- **Kod i pastër UTF-8:** Pa tekst hyrës narrativ; kthe drejtpërdrejt blloqet e kodit.