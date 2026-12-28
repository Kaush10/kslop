import { art, GAMES } from './catalog'
import styles from './support.css?inline'
import { theme } from './ui'

export const Support = () => (
  <main className="support">
    <style>{styles}</style>
    <div className="panels" aria-hidden="true">
      {GAMES.map((game) => (
        <img key={game.id} src={art(game.id, 'hero-1200')} style={theme(game)} alt="" />
      ))}
    </div>
    <div className="ask">
      <h1>Help make the next one</h1>
      <p>Every game here is free to play in your browser. If you had a good time, these are the two things that help most.</p>
      <ul data-group>
        <li>
          <h2>Patreon</h2>
          <p>Backing buys time for new games, and for more tracks, roads and worlds in these ones.</p>
          <a className="key main" href="https://www.patreon.com/c/kaush10" data-first data-entry>
            Back kslop on Patreon
          </a>
        </li>
        <li>
          <h2>Ridu Station on Discord</h2>
          <p>Report a bug, suggest what comes next, or show off your best run.</p>
          <a className="key" href="https://discord.gg/Evjv4QyGyX">
            Join the Discord
          </a>
        </li>
      </ul>
    </div>
  </main>
)
