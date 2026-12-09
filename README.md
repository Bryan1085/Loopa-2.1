# Loopa Cube Project Gallery

https://github.com/Bryan1085/Prueba-ecosistema-loopa.git

este es un repositorio de GitHub que quiero migrar aqui, ábrelo, reprodúcelo y despues continuamos haciendo cambios

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/a48f8c25-8bee-490a-bb6a-30e195469a78).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

## Vercel preview

The Vercel deployment serves the built app and its API/WebSocket routes. Companion and project-sync sessions use Redis so multiple function instances can share device state. Configure `REDIS_URL` in the Vercel **Preview** environment before deploying a preview; keep it out of source control and local logs.

Run `vercel` from the linked project directory to create a preview. Test that preview before using `vercel --prod`; production deployment is a separate, explicit step. If Vercel Deployment Protection is enabled, each device must be authenticated to access the preview.
