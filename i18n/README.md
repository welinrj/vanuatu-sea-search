# English and Bislama

- `VSS-Bislama.json` the Bislama pack by R.J. Welin (577 lines), unchanged
- `extra.txt` the lines the pack does not have, one a line: `English = Bislama`. `{0}` `{1}` are values the page fills in
- `runtime.js` the small program that looks the words up, remembers the choice and changes the language
- `build.py` puts them together into `site/v-*/lang.js`

To change a Bislama line: edit it in `extra.txt` (it wins over the pack), run `python3 i18n/build.py`, then give the version folder and `sw.js` their new names as for any other change.

In the code, English stays where it is: `` tr`Wind ${kn} kn` ``. If a line has no Bislama the English is shown. The language is kept on the phone under `vss-lang`, apart from the case (`vss-sar`) and never in shared links. GPS (GPX) and map (GeoJSON) files are the same in both languages.

## To be checked by a Bislama speaker who works in rescue
Emergency line, "Do not go out to search alone", "No connection to the weather services", the warning that it is an estimate, search under water, "If the person has drowned", "Do not stop a search on time alone", detection range, and the About text.
