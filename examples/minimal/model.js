// A tiny ZooSchem model: a context holds systems, a system its containers, a container its components,
// and a component its classes (Structure lens) and flows (Behavior lens).
window.ZOOSCHEM_MODEL = (function () {
  "use strict";

  function edge(from, to, label, type, lens) { return { from: from, to: to, label: label, type: type || "use", lens: lens }; }

  var books = {
    kind: "component", id: "books", title: "Books", sub: "Component", text: "Lists books and lends them to readers.",
    children: [
      { kind: "class", id: "books.BookService", title: "BookService", sub: "class", text: "The lending rules.",
        attrs: ["repo: BookRepository", "maxLoans: Int"],
        children: [
          { kind: "method", id: "books.BookService.lend", title: "lend(bookId, readerId)", text: "Lends a free book to a reader under the loan limit." },
          { kind: "method", id: "books.BookService.giveBack", title: "giveBack(bookId)", text: "Marks a book as returned." }
        ] },
      { kind: "class", id: "books.BookRepository", title: "BookRepository", sub: "interface", text: "Stores books and loans.", attrs: [],
        children: [
          { kind: "method", id: "books.BookRepository.find", title: "find(bookId) -> Book?", text: "Looks a book up." },
          { kind: "method", id: "books.BookRepository.save", title: "save(book)", text: "Writes a book and its loan." }
        ] }
    ],
    edges: [edge("books.BookService", "books.BookRepository", "uses", "use", "s")],
    flows: [
      { kind: "flow", id: "books.lend", title: "Lend a book", sub: "Block schema", text: "From a request to a loan.",
        children: [
          { kind: "start", id: "books.lend.start", title: "Reader asks for a book" },
          { kind: "decision", id: "books.lend.free", title: "Book free and under the limit?" },
          { kind: "action", id: "books.lend.mark", title: "Record the loan" },
          { kind: "end", id: "books.lend.end", title: "Done" }
        ],
        edges: [
          { from: "books.lend.start", to: "books.lend.free", type: "flow" },
          { from: "books.lend.free", to: "books.lend.mark", label: "yes", type: "flow" },
          { from: "books.lend.free", to: "books.lend.end", label: "no", type: "flow" },
          { from: "books.lend.mark", to: "books.lend.end", type: "flow" }
        ] }
    ]
  };

  var api = { kind: "container", id: "api", title: "API", sub: "Container · HTTP", text: "Serves books and loans.", children: [books], edges: [] };
  var web = { kind: "container", id: "web", title: "Web app", sub: "Container · Browser", text: "The pages readers use.", children: [], edges: [] };
  var library = {
    kind: "system", id: "library", title: "Library", sub: "Internal system", text: "Lends books to readers.",
    children: [web, api], edges: [edge("web", "api", "calls", "use", "s")]
  };

  return {
    kind: "world", id: "world", title: "Library", sub: "Context", text: "A lending library and its readers.",
    children: [box("actor", "reader", "Reader", "Actor", "Borrows and returns books."), library],
    edges: [edge("reader", "library", "borrows books", "use", "s")]
  };

  function box(kind, id, title, sub, text) { return { kind: kind, id: id, title: title, sub: sub, text: text }; }
})();
