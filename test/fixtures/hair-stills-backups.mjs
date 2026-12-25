// Two backups from the Hair Stills vault with "Fictional rehearsal only".
// They contain a single synthetic JPEG. The edited backup also saves a note and favorite.
function backupFixture(lines) {
  return new Blob([Buffer.from(lines.join(''), 'base64')], { type: 'application/octet-stream' });
}

export const initialBackup = backupFixture([
  'SEFJUlNUMQp/uDbbEAo1m/HYtuZVVJ5xNjY4YWM2ZDgtODMxYi00MWI4LWEzMjgtNjk1MDIwYzFjYjU2AAABv4yBPBO4VH43',
  'yJ8rWK5Uc3WNcPgJnmOpG6LF1U5f/aEwjs84QfHjzKL0mm3oIuYVn/on6pFkqBRBfREpV+XlZHfc3bq18WyLCgtPxJbDISXd',
  'pdGm5hjNysIDDy10m43tUILIeqrqbfqZ0yA8UqfVOZnuGIjbuMQy3ebfru9W62cc+Xl4r78WQoBKcrQX3XAtZh6PoQRCDIlY',
  '/zdAqC6GAbhUs6Y0NXdqmA8Ub+9IT7p8pLw2pflB89+koKbxucdbKmUec2mW0A624u7hprWIMl6kr3SANJbBzxHPI0QfzBC1',
  '7p1lQ3uz2+RWER+mSScf33Up5I1cTSoXL3kqFGUn8f7IWDoj1DEJkhBUJ2Cov/RO1Yi0fXOwnHq7cbG3UeVopHpCDdvGEi60',
  'gzOGVyQ1oO5vuhg9NVkSvmKkOSwjlT6ThrFhEk1+Pg+iV4kvvmx2cvS/+CHK7P5/Ll61szRZqPBdWr3nIr019tOTzmS6yVIR',
  'A0OuR4zC3nuyDToxFoCoDhp2r3LHyB0runx9aG9Sevwp/eNoBmQrsUIgXn6DfPZZ5NNGoAYKGO007bawUMcCa/6F7j/bqFZ9',
  '7bQPfLrDH93CO8o+bV7dSjaRtMEJADR7fOxYEAROenqOGMh1A3WTDa8/4ynEmjvmGYRvMlSQFhc10JZJi0djl/sjHmKlqDN8',
  'Yvi60B1iChiLooDgUCv2kGSGPXzX02yMbG4X/WC+OrSh+zuzSJN48uqBA0EaskVzQgkE48PDxz87TqJfa7i3and9qzATdMAy',
  'PTDHDnqRjfo1PknIdzx7kHZayqLGmpctikbVxLzqSEhNIjb6vfGkj6XEcFLOBNCTRSPuXilhVgI8MKg63KwfyIT1K75Op7/0',
  'bVQ0bOtvwtWeXXvw+x1yjk9w4WeRgnqX41aXrrZJb9rVKKeRglY+',
]);

export const editedBackup = backupFixture([
  'SEFJUlNUMQp/uDbbEAo1m/HYtuZVVJ5xZjZlZTllOWQtZmM4My00ZTc5LTkwNjQtNGIwMTFmZjY1NTZjAAAB3C/eeZ34VWDy',
  'LcOrdvriqr/+C8vBjFrg+Ira15cTz6IN2RCJVkDw9npyX19xVRrpZV7UTz6TGyAbiHLemXx9km5Lrv/1PzNloohxPb09BsKk',
  'SYYNeAuICexavcRE+oW6Vs+Z051nmfQNKMJ/qdBbACCBA6SleUXioPsg6+HaagyzxvhebT+xA4T7Prw8ddn+eU8BXRq3Jele',
  'ZGc3q3BGaCOk5mtqEN1fvbQHNCVh49EO4lMVaawqH0IrFE4PKuMdJ6uhnK6jUM1Q2V6q5AXbX0aO9KYT1HXapm47vJ/tQvho',
  '8pEcocLqtOPq5uDCV2IJjawAyY0laVl7HTKx7QORCyliJqrseLZ5EZCMGwuMKWb+gI9LTR/f4LnRJR97RuwTum4XodlC+upz',
  'ZrUORowRtzHSVrP2riZXmhGBDaXC0HJEvWx8P3pwik3wBY6/n0FMj1V/gWsEguP8fQpAWOaje6Z/g+Sj7SvSgIHCo09ou6sh',
  '/s5KfoADgz7VLXCa3CwbFCeA2QvusUFK33OjxRI8Y7BpBbpS6/UqTTEPR+5dLAmlyg62FFblrDy+wTYoltU3RdZlTDZpA8d7',
  'jXEuWNEadgYAvMM/1ndRNJCoTmYr2OaXMaI6+3wZuKhL5tWo3cI7yj5tXt1KNpG0wQkANHt87FgQBE56eo4YyHUDdZMNrz/j',
  'KcSaO+YZhG8yVJAWFzXQlkmLR2OX+yMeYqWoM3xi+LrQHWIKGIuigOBQK/aQZIY9fNfTbIxsbhf9YL46tKH7O7NIk3jy6oED',
  'QRqyRXNCCQTjw8PHPztOol9ruLdqd32rMBN0wDI9MMcOepGN+jU+Sch3PHuQdlrKosaaly2KRtXEvOpISE0iNvq98aSPpcRw',
  'Us4E0JNFI+5eKWFWAjwwqDrcrB/IhPUrvk6nv/RtVDRs62/C1Z5de/D7HXKOT3DhZ5GCepfjVpeutklv2tUop5GCVj4=',
]);
