# Ruta

[![CI](https://github.com/jpysh/ruta/actions/workflows/ci.yml/badge.svg)](https://github.com/jpysh/ruta/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/jpysh/ruta/badge)](https://scorecard.dev/viewer/?uri=github.com/jpysh/ruta)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/15691/badge)](https://www.bestpractices.dev/projects/15691)
[![Security](https://img.shields.io/badge/security-policy-blue.svg)](SECURITY.md)

**Your centre's day, printed and ready by 7 am.** Open-source scheduling for Ayurveda centres, therapy studios and wellness retreats.

[Website](https://ruta.jains.es) · [Live demo](https://ruta-demo.jains.es) · [Free cloud trial](https://ruta.jains.es/start) · [Self-host guide](docs/self-host.md) · [Admin guide](docs/admin-guide.md)

<a href="https://ruta.jains.es/ruta/video.mp4"><img src="site/public/ruta/video.gif" width="260" alt="30 seconds on a phone: sign up, the example day, Make it mine, and tomorrow planned"></a>

Plan residents and their stays, therapists, rooms, therapies and daily programme in one place. Auto-assign fills the day around room amenities, therapist time off and opening hours, and the day sheet prints every resident's treatments and meals for the notice board. Built for residential Ayurveda centres; nothing in it is Ayurveda-specific.

Made for the admin's phone. A desktop only widens it.

<p>
<img src="docs/guide/1-today.png" width="200" alt="Today: the day's treatments grouped by hour">
<img src="docs/guide/2-fix.png" width="200" alt="For your action: a therapist on leave, each treatment with a suggested replacement">
<img src="docs/guide/3-book.png" width="200" alt="Book a treatment: the next free slot, best resident first">
</p>

<a href="docs/guide/sheets/sheet-day.pdf"><img src="docs/guide/4-day-sheet.png" width="640" alt="The printed day sheet: one row per resident, their treatments in time columns, meals and diet notes above"></a>

Every morning it prints these, from the example centre: [day sheet](docs/guide/sheets/sheet-day.pdf) · [therapist sheets](docs/guide/sheets/sheet-therapist.pdf) · [kitchen](docs/guide/sheets/sheet-kitchen.pdf) · [doctor](docs/guide/sheets/sheet-doctor.pdf).

## Three ways in

1. **Look around:** the [live demo](https://ruta-demo.jains.es), a busy example centre. Nothing to install.
2. **Try it on your centre:** a [free cloud trial](https://ruta.jains.es/start). We host it; you get a web address for every phone.
3. **Run it yourself, free:** on a computer that stays on at the centre. Phones reach it over the centre Wi-Fi, or from anywhere with your own web address. [Self-host guide](docs/self-host.md).

## Cloud or self-host?

Same app, same features. The difference is who runs it.

| | Self-host | Ruta Cloud |
|---|---|---|
| Price | Free | Monthly per centre, [see pricing](https://ruta.jains.es) |
| Hosting, HTTPS, backups, updates | You | Us |
| Support by WhatsApp, email or phone | Community | Included |
| Setup help with your therapies, rooms and rota | No | Included |

You can move between them at any time and always leave with your data.

## Set it up for centres near you

IT firms and consultants can install, support and resell Ruta for centres in their region. Partners get a margin on Ruta Cloud, a commercial licence where needed, and a listing on the website. [Tell us about your region](https://github.com/jpysh/ruta/discussions/1058) or write via [jains.es/ruta](https://ruta.jains.es).

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) on a computer with about 2 GB of free memory. Tested on macOS.

```bash
git clone https://github.com/jpysh/ruta.git
cd ruta
docker compose up -d
```

Open **http://localhost:8080** (or `http://<computer-name>.local:8080` from a phone on the same Wi-Fi) and sign in as `admin@example.com` / `demo1234`. The first boot seeds an example centre (about 40 residents a day), and a setup wizard asks for your centre's name and hours. Change the password before putting it on a network.

Running it for a real centre (Wi-Fi only, or a web address with HTTPS, plus backups and updates): [docs/self-host.md](docs/self-host.md).

## Stack

React, Vite and TypeScript front end; Express, Prisma and PostgreSQL 16 API; Playwright end-to-end tests. Two containers in total.

## Contributing

Issues and pull requests welcome. Have an idea for your centre? [Propose it in Ideas](https://github.com/jpysh/ruta/discussions/categories/ideas); ideas with a real centre behind them go first. Guide: [CONTRIBUTING.md](CONTRIBUTING.md). Security reports: [SECURITY.md](SECURITY.md). Not sure if it's a bug? Ask in [Discussions](https://github.com/jpysh/ruta/discussions).

## License

[AGPL-3.0](LICENSE) © jpysh

Free to run for your own centre, to read and to change. If you run a modified copy as a service for others, you must publish your changes under the same licence. To resell or embed it without that, ask for a commercial licence: open a [Discussion](https://github.com/jpysh/ruta/discussions) or write via [jains.es/ruta](https://ruta.jains.es).
