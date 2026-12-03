# Shop architecture

## Context

```mermaid
C4Context
  title Shop in context
  Person(customer, "Customer", "Buys things online")
  System(shop, "Shop", "Sells things")
  System_Ext(pay, "Payment provider", "Charges cards")
  Rel(customer, shop, "Places orders", "HTTPS")
  Rel(shop, pay, "Charges", "REST")
```

## Containers

```mermaid
C4Container
  title Shop containers
  Person(customer, "Customer")
  System_Ext(pay, "Payment provider")
  System_Boundary(shop, "Shop") {
    Container(web, "Web app", "React", "Pages and cart")
    Container(api, "API", "Spring Boot", "Orders and payments")
    ContainerDb(db, "Database", "PostgreSQL", "Orders")
  }
  Rel(customer, web, "Uses")
  Rel(web, api, "Calls", "JSON/HTTPS")
  Rel(api, db, "Reads and writes", "SQL")
  Rel_Back(pay, api, "Charges")
```

## Checkout

```mermaid
flowchart TD
    A([Customer clicks Pay]) --> B{Cart valid?}
    B -->|No| C[Show errors]
    B -- Yes --> D[Charge the card]
    D --> E{Charged?}
    E -->|yes| F[Mark the order paid]
    E -->|no| C
    F --> G([Done])
    C --> G
```

```mermaid
sequenceDiagram
    participant W as Web app
    participant O as OrderService
    actor C as Customer
    C->>W: Pay
    W->>+O: checkout(cartId)
    O->>O: validate(cart)
    O-->>-W: order
    Note over W,O: the card is charged later
```

```mermaid
stateDiagram-v2
    [*] --> New
    New --> Paid : payment ok
    New --> Cancelled : timeout
    Paid --> Shipped : sent
    Shipped --> [*]
    Cancelled --> [*]
    state "Waiting for payment" as New
```

```mermaid
classDiagram
    class OrderService {
        +OrderRepository repo
        +checkout(cartId) Order
        +cancel(orderId)
    }
    class Order {
        +String id
        +Status status
    }
    class OrderRepository
    <<interface>> OrderRepository
    OrderService --> OrderRepository : saves
    OrderService ..> Order
    Order *-- LineItem
    JpaOrderRepository ..|> OrderRepository
```
