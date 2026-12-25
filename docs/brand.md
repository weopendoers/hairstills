# Hair Stills

Use **Hair Stills** with a space and capital H and S. The app header reads **Hair Stills by OpenDoers**. Use the supplied vector lettering on white or a light surface. Both dots are intentional. The dot in Hair is chestnut and the dot in Stills is silver sage.

![Hair Stills by OpenDoers](../src/hair-stills-header.svg)

| Artwork | Purpose |
| --- | --- |
| [Mark](../src/hair-stills-icon.svg) | Three strands inside a viewfinder with a gold capture dot |
| [Wordmark](../brand/hair-stills-wordmark.svg) | Outlined title without a font dependency |
| [Credit](../brand/by-opendoers.svg) | OpenDoers sprout and product credit |
| [App header](../src/hair-stills-header.svg) | Approved 157 × 40 composition with the title at 90% of its initial size |
| [192 px](../src/icon-192.png) and [512 px](../src/icon-512.png) | White PWA icons with the original mark's padding |

Use ink `#1B3029`, chestnut `#9E5735` and silver sage `#7B8A82` for the strands and title. The frame and credit use `#176642`. The capture dot uses `#D89132`. Preserve the aspect ratio and avoid duplicate text beside the header.

## Export

The mark, wordmark and credit are the vector sources. The app ships the generated header and icons directly. Only artwork export needs Python 3 with `resvg-py==0.6.0`. Run these commands from the project root.

```sh
python3 brand/export.py --check
python3 brand/export.py --kit /tmp/hair-stills-artwork
```

The first command checks the committed app files. The second regenerates them and exports white and transparent SVG and PNG artwork, including a horizontal logo without the credit.
