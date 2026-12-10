import Image from "next/image";

const kenStoryUrl = "https://www.asufoundation.org/cf/changing-futures/transform-global-education/thunderbird-second-language-acquisition-program-CA109532.html";
const kenEventUrl = "https://t-birdconnect.com/events/55051";

export default function AboutPage() {
  return (
    <main className="workspace-page info-page about-page">
      <section className="info-hero editorial-hero">
        <span className="eyebrow">ABOUT</span>
        <h1>Conversation practice <span>without the pressure.</span></h1>
        <p>Beyond Hello is an AI-guided conversation studio developed through the Thunderbird AI Hatchery. It gives learners a focused place to speak, listen, replay, and reflect before a live language conversation.</p>
      </section>

      <div className="about-overview">
        <section className="info-card about-builder-card">
          <span className="editorial-section-number" aria-hidden="true">01</span>
          <h2>Built by Glady Shava</h2>
          <p>Glady is an industrial and manufacturing engineer from Zimbabwe and a member of the Thunderbird AI Hatchery.</p>
        </section>
        <section className="info-card about-purpose-card">
          <span className="editorial-section-number" aria-hidden="true">02</span>
          <h2>What this tool is</h2>
          <p>A practice environment for building comfort with spontaneous speaking. It offers descriptive coaching guidance, not an official proficiency rating, certification, pass/fail result, or readiness decision.</p>
        </section>
      </div>

      <section className="about-inspiration" aria-labelledby="about-inspiration-title">
        <div className="about-inspiration-heading">
          <span className="eyebrow">THE INSPIRATION</span>
          <h2 id="about-inspiration-title">A language can open an unexpected path.</h2>
          <p>Ken Valvur&apos;s Thunderbird story inspired Beyond Hello.</p>
        </div>
        <div className="about-story">
          <figure className="about-story-photo">
            <div className="about-portrait-frame">
              <Image className="about-portrait-image" src="/ken-valvur-event.webp" alt="Ken Valvur" width={1920} height={1080} unoptimized />
            </div>
            <figcaption><a href={kenEventUrl} target="_blank" rel="noopener noreferrer">Photo via T-bird Connect</a></figcaption>
          </figure>
          <div className="about-story-copy">
            <h3>Ken Valvur &rsquo;88</h3>
            <p className="about-story-role">Bento Sushi founder · Thunderbird alum</p>
            <blockquote cite={kenStoryUrl}>
              <p>&ldquo;I came to Thunderbird as an English-speaking Canadian accountant, and left a year later transformed into a Japanese-speaking investment banker, with dreams of being an entrepreneur. I had absolutely no idea when I arrived in Arizona that I would ever go to Japan, let alone start two Japan-focused businesses later in life. That is the power of Thunderbird.&rdquo;</p>
            </blockquote>
            <a className="about-story-source" href={kenStoryUrl} target="_blank" rel="noopener noreferrer">Source: ASU Foundation</a>
          </div>
        </div>
      </section>
    </main>
  );
}
