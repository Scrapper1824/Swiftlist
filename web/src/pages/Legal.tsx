import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { AppShell, PageFade, PageHead } from "../components/AppShell";
import { api, type LegalInfo } from "../lib/api";

/*
 * The Privacy Policy, Terms and Copyright pages. They describe what the code really does, so check
 * them whenever Swiftlist starts to collect, share or keep something new. When their meaning changes,
 * also change LEGAL_VERSION in server/legal.ts, which is the date shown and asks everyone to agree again.
 */

const A = ({ to, children }: { to: string; children: ReactNode }) => <Link to={to} className="text-accent-hi hover:underline">{children}</Link>;
const B = ({ children }: { children: ReactNode }) => <b className="font-semibold text-ink">{children}</b>;
const Items = ({ children }: { children: ReactNode }) => <ul className="list-disc space-y-2 pl-5 marker:text-faint">{children}</ul>;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="font-display text-xl font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

function LegalPage({ title, children }: { title: string; children: (info: LegalInfo) => ReactNode }) {
  const [info, setInfo] = useState<LegalInfo | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    document.title = `${title} · Swiftlist`;
    api<LegalInfo>("/legal").then(setInfo).catch(() => setError(true));
    return () => { document.title = "Swiftlist"; };
  }, [title]);
  return (
    <AppShell>
      <PageFade>
        <article className="mx-auto max-w-2xl">
          <PageHead title={title} />
          {error && <p className="mt-6 text-muted">This page couldn't load. Refresh to try again.</p>}
          {info && (
            <>
              <p className="mt-2 text-sm text-faint">In effect from {longDate(info.version)}</p>
              <div className="mt-8 space-y-9 text-lg leading-relaxed text-muted">{children(info)}</div>
            </>
          )}
        </article>
      </PageFade>
    </AppShell>
  );
}

const operator = (i: LegalInfo) => i.operatorName || "the person who runs this site";

function Email({ info }: { info: LegalInfo }) {
  return info.contactEmail
    ? <a href={`mailto:${info.contactEmail}`} className="break-words text-accent-hi hover:underline">{info.contactEmail}</a>
    : <>the person who shared this site with you (a contact email hasn't been added yet)</>;
}

export function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy">
      {(info) => (
        <>
          <Section title="The short version">
            <p>
              Swiftlist keeps what it needs to run your wishlists: your name, email, password and what you put on your lists.
              There are no ads, no analytics and no tracking. Your information isn't sold. You can download or delete your data at any time in <A to="/settings">Settings</A>.
            </p>
          </Section>

          <Section title="Who is responsible">
            <p>
              This Swiftlist is run by {operator(info)}{info.location && <>, based in {info.location}</>}. That is who "we" means here.
              For anything about your privacy, contact <Email info={info} />.
            </p>
          </Section>

          <Section title="What we collect">
            <Items>
              <li><B>Your account:</B> your name, email address and password. The password is stored only as a scrambled hash that we can't read.</li>
              <li><B>Your lists:</B> titles, descriptions, links, prices, pictures, notes and anything else you add. If you upload a saved Amazon list, we read the items from it and don't keep the page itself.</li>
              <li><B>Sharing:</B> the share links you make, the shared lists you open while signed in, and the gifts you mark as yours.</li>
              <li><B>Agreement:</B> which version of the Terms you agreed to and when.</li>
              <li><B>Invites:</B> if the person who runs this site invites you, the name they write on the invite, until it's used, cancelled or expires.</li>
              <li><B>Technical information:</B> when you signed in, and your IP address. Swiftlist uses the IP address in memory to limit abuse and doesn't save it to its database.</li>
              <li><B>Server logs:</B> errors, links that couldn't be read, and actions the admin takes on accounts, which can include an email address.{!info.sendsEmail && " Password reset requests are logged too, with your email address and the reset link, because this server doesn't send email."}</li>
            </Items>
            <p>You don't need an account to look at a list someone shared with you.</p>
          </Section>

          <Section title="Why we use it">
            <Items>
              <li><B>To give you the service you signed up for:</B> signing you in, saving your lists, filling in product details, checking prices, sharing and password resets. For people in the EU and UK, the legal basis is our contract with you.</li>
              <li><B>To keep Swiftlist safe and working:</B> limiting abuse, fixing errors and handling reports. The legal basis is our legitimate interest in running a secure service.</li>
              <li><B>To follow the law,</B> such as answering a valid legal request. The legal basis is legal obligation.</li>
            </Items>
            <p>We don't use your information for advertising, profiling or automated decisions about you, and we don't send marketing email.</p>
          </Section>

          <Section title="Who can see it">
            <Items>
              <li><B>People with your share link</B> can see that list, including its notes, and your name. Anyone who gets the link can open it, so share it with care. You can turn a link off at any time.</li>
              <li><B>Other people on a shared list</B> can see your name while you're viewing it signed in. They can also see which gifts you marked. The list's owner sees who is viewing, but Swiftlist doesn't show them who marked a gift.</li>
              <li><B>The person who runs this site</B> can see your name, email, when you joined and how many lists you have. They run the server, so they are also technically able to reach what's stored on it.</li>
              <li><B>Stores:</B> when you add a link, our server visits the store to read the product's details, and visits again about once a day to check the price. The store sees our server, not you. If a picture couldn't be copied to our server, your browser loads it from the store, which then sees your IP address. Stores you visit from a list have their own privacy policies.</li>
              <li><B>Companies that keep the site running,</B> such as the internet and network providers that carry its traffic{info.sendsEmail && ", and the email provider that delivers password resets"}.</li>
              <li><B>Authorities,</B> if the law requires it or it's needed to protect someone's safety or rights.</li>
            </Items>
            <p>We don't sell your personal information or share it for advertising, and haven't done so.</p>
          </Section>

          <Section title="Cookies">
            <p>
              Swiftlist sets one cookie, <B>swiftlist_session</B>, which keeps you signed in for up to 30 days. It also remembers your light or dark theme in your browser's storage.
              Both are needed for features you asked for, so there's no cookie banner to click.
            </p>
            <p>
              No other company places cookies or tracks you across websites through Swiftlist. Because nobody is tracked, the site works the same if your browser sends a Do Not Track or Global Privacy Control signal.
            </p>
          </Section>

          <Section title="How long we keep it">
            <Items>
              <li><B>Your account and lists:</B> until you delete them. Deleting your account removes your lists, notes, share links and marked gifts right away, along with saved pictures nobody else's list uses.</li>
              <li><B>Sign-ins:</B> up to 30 days. <B>Password reset links:</B> they stop working after one hour and are cleared shortly after.</li>
              <li><B>Pictures you replaced</B> may stay on the server without a link to your account. Contact us if you want one removed.</li>
              <li><B>Server logs and any backups</B> can hold older information for a while, until they are overwritten or deleted.</li>
            </Items>
          </Section>

          <Section title="Your choices and rights">
            <p>In <A to="/settings">Settings</A> you can change your name, download your data as a file and delete your account. You can edit or delete anything on your lists yourself.</p>
            <p>
              Depending on where you live, you may also have the right to see, correct, delete, move or limit the use of your information, or to object to it.
              To use any of these rights, or to change your email address, contact <Email info={info} />. We'll answer within the time the law sets, and we won't treat you differently for asking.
              We may need to check that the account is yours.
            </p>
            <p>If you're in the EU or UK, you can also complain to your data protection authority.</p>
          </Section>

          <Section title="Children">
            <p>
              Swiftlist accounts are for people 13 and older, and we don't knowingly collect personal information from children under 13. A parent can make a list for a child from the parent's own account.
              If you think a child under 13 has made an account, contact <Email info={info} /> and we'll delete it.
            </p>
          </Section>

          <Section title="Keeping it safe">
            <p>
              We protect accounts with hashed passwords, sign-in limits, private share links and restricted access to the server. No website can promise perfect security.
              If a breach affects your personal information, we'll notify you as the law requires.
            </p>
          </Section>

          <Section title="Where it's kept">
            <p>
              Your information is stored on a server run by {operator(info)}{info.location && <> in {info.location}</>}. If you use Swiftlist from another country, your information is sent to and kept there, where privacy laws may be different from yours.
            </p>
          </Section>

          <Section title="Changes">
            <p>If we change this policy in a way that matters, we'll update the date at the top and show a notice in Swiftlist the next time you sign in.</p>
          </Section>
        </>
      )}
    </LegalPage>
  );
}

export function TermsPage() {
  return (
    <LegalPage title="Terms of Service">
      {(info) => (
        <>
          <Section title="The agreement">
            <p>
              These terms are an agreement between you and {operator(info)} ("we"), who runs this Swiftlist. By making an account you agree to them.
              If you open a shared list without an account, the rules about acceptable use apply to you too. If you don't agree, please don't use Swiftlist.
            </p>
            <p>The <A to="/privacy">Privacy Policy</A> explains how your information is handled.</p>
          </Section>

          <Section title="Who can have an account">
            <Items>
              <li>You must be 13 or older. If you're under 18, or under the age of adulthood where you live, a parent or guardian must agree to these terms for you.</li>
              <li>Use an email address you can open, and keep your password to yourself. You're responsible for what happens in your account.</li>
              <li>If someone else gets into your account, change your password and tell us.</li>
            </Items>
          </Section>

          <Section title="Your lists">
            <p>
              What you add stays yours. You give us permission to store, copy and show it only as needed to run Swiftlist for you and the people you share with. That permission ends when you delete it, apart from copies that remain in backups for a while.
            </p>
            <p>Only add things you have the right to share. Remember that anyone with a share link can see that list, so leave out anything private, such as a home address.</p>
          </Section>

          <Section title="What's not allowed">
            <p>Don't use Swiftlist to:</p>
            <Items>
              <li>break the law, or link to illegal, stolen or fraudulent goods</li>
              <li>harass, threaten or impersonate anyone, or post someone's private information</li>
              <li>post sexual content involving minors, or content that promotes violence or hatred</li>
              <li>share content that infringes someone's copyright, trademark or other rights</li>
              <li>send spam, or spread scams or malware</li>
              <li>break into accounts, get around limits, overload the server or collect other people's data</li>
            </Items>
          </Section>

          <Section title="Prices, products and stores">
            <p>
              Prices, pictures and names are read automatically from store pages and can be wrong, out of date or missing. The store's own page is what counts, so check it before you buy.
              Swiftlist doesn't sell anything. A purchase is between you and the store, including delivery, returns and refunds.
            </p>
            <p>Swiftlist isn't connected to or endorsed by the stores it links to. Their names, logos and pictures belong to their owners.</p>
            <p>Marking a gift tells other people you plan to buy it. It doesn't reserve or order the item, and we can't promise that a surprise will stay secret.</p>
          </Section>

          <Section title="Copyright complaints">
            <p>If something on a list infringes your copyright, follow the steps on the <A to="/copyright">Copyright page</A>. We close the accounts of people who repeatedly infringe.</p>
          </Section>

          <Section title="Ending your account">
            <p>
              You can delete your account in <A to="/settings">Settings</A> at any time. We may remove content, or turn off or delete an account, if it breaks these terms, puts others at risk or if the law requires it.
              Swiftlist is free and may change or shut down. If it's going to shut down, we'll try to give you time to download your data first.
            </p>
          </Section>

          <Section title="No warranty">
            <p>
              Swiftlist is provided "as is" and "as available". As far as the law allows, we make no warranties, express or implied, including that it will be accurate, uninterrupted, secure or fit for a particular purpose. Keep your own copy of anything important.
            </p>
          </Section>

          <Section title="Limits on liability">
            <p>
              As far as the law allows, we aren't liable for indirect or consequential losses, lost data, lost profits, or problems with a store or a purchase, that come from using Swiftlist.
              Our total liability for any claim is limited to the amount you paid us to use Swiftlist in the past 12 months, or 50 US dollars if that is more.
            </p>
            <p>Some places don't allow these limits. Nothing here limits liability that can't legally be limited, or takes away rights you have as a consumer.</p>
          </Section>

          <Section title="Law and disputes">
            <p>
              Please contact us first so we can try to sort a problem out.
              {info.location
                ? <> These terms follow the laws of {info.location}, and disputes go to the courts there. If you're a consumer living somewhere else, you keep any protection and choice of court your local law gives you.</>
                : <> The laws that apply are those of the place where the person who runs this site is based, along with any consumer protection your local law gives you.</>}
            </p>
          </Section>

          <Section title="Changes">
            <p>
              We may update these terms. If a change matters, we'll show it in Swiftlist and ask you to agree again. If you don't want to, you can delete your account.
              If one part of these terms can't be enforced, the rest still applies.
            </p>
          </Section>

          <Section title="Contact">
            <p>For questions, or to report a list or a person, contact <Email info={info} />.</p>
          </Section>
        </>
      )}
    </LegalPage>
  );
}

export function CopyrightPage() {
  return (
    <LegalPage title="Copyright">
      {(info) => (
        <>
          <Section title="Report something that's yours">
            <p>People choose what goes on their own lists. If a list on this site uses your work without permission, send us a notice and we'll act on it promptly. Under US law (17 U.S.C. § 512), the notice needs:</p>
            <Items>
              <li>what work was copied</li>
              <li>where it is on Swiftlist, with the full link to the shared list and the item's name</li>
              <li>your name, address, phone number and email</li>
              <li>a statement that you believe in good faith that the use isn't allowed by the copyright owner, its agent or the law</li>
              <li>a statement that the notice is accurate and, under penalty of perjury, that you're the owner or allowed to act for the owner</li>
              <li>your physical or electronic signature</li>
            </Items>
          </Section>

          <Section title="Where to send it">
            <address className="not-italic">
              {info.operatorName && <>{info.operatorName}<br /></>}
              {info.postalAddress && <>{info.postalAddress}<br /></>}
              {info.phone && <>{info.phone}<br /></>}
              Email: <Email info={info} />
            </address>
          </Section>

          <Section title="If we removed something of yours">
            <p>If you think it was a mistake, you can send a counter-notice to the same place with:</p>
            <Items>
              <li>what was removed and where it was</li>
              <li>a statement, under penalty of perjury, that you believe in good faith it was removed by mistake or misidentification</li>
              <li>your name, address and phone number</li>
              <li>a statement that you accept the jurisdiction of the US federal court for your district (or, outside the US, any district where we can be found), and will accept legal papers from the person who complained</li>
              <li>your physical or electronic signature</li>
            </Items>
            <p>We'll pass it to the person who complained. We may put the content back in 10 to 14 business days unless they tell us they've gone to court.</p>
          </Section>

          <Section title="Repeat infringement">
            <p>We turn off or delete the accounts of people who repeatedly infringe copyright. Knowingly sending a false notice or counter-notice can make you liable for damages.</p>
          </Section>
        </>
      )}
    </LegalPage>
  );
}
