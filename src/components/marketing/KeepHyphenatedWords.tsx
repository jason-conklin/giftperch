import { Fragment } from "react";

/**
 * Renders text so hyphenated compounds ("hard-to-shop-for") never break
 * across lines in large display headings.
 */
export function KeepHyphenatedWords({ text }: { text: string }) {
  const words = text.split(" ");
  return (
    <>
      {words.map((word, index) => (
        <Fragment key={`${word}-${index}`}>
          {index > 0 ? " " : null}
          {word.includes("-") ? (
            <span className="whitespace-nowrap">{word}</span>
          ) : (
            word
          )}
        </Fragment>
      ))}
    </>
  );
}
